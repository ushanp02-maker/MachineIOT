"""Run with RUN_INTEGRATION=1 against a local demo instance and Firebase emulators."""
from datetime import datetime, timedelta, timezone
import json
import os
import time
import uuid
from urllib.parse import urlencode

import pytest

from demo import AUTH, BASE, PROJECT, call, verified_user
from synthetic import generator, reading

pytestmark = pytest.mark.skipif(os.getenv("RUN_INTEGRATION") != "1", reason="requires the running local stack")


def actor(name):
    email = f"{name}-{uuid.uuid4().hex[:12]}@example.test"
    return email, verified_user(email, "local-test-only-" + uuid.uuid4().hex)


def request(path, token=None, company=None, body=None, method=None):
    return call(BASE + path, body, token=token, company=company, method=method)


@pytest.fixture(scope="module")
def context():
    email_a, admin_a = actor("tenant-a")
    _, admin_b = actor("tenant-b")
    company_a = request("/companies", admin_a, body={"name": "Integration A"})["id"]
    company_b = request("/companies", admin_b, body={"name": "Integration B"})["id"]
    machine_a = request("/machines", admin_a, company_a, {"name": "Test Pump", "type": "Water pump"})["id"]
    machine_b = request("/machines", admin_b, company_b, {"name": "Private Fan", "type": "Industrial fan"})["id"]
    return email_a, admin_a, admin_b, company_a, company_b, machine_a, machine_b


def provision(admin, company, machine):
    pair = request("/devices", admin, company, {"name": "Integration sensor", "synthetic": True})
    pair_data = {"deviceId": pair["id"], "code": pair["code"], "hardwareId": "test-" + pair["id"]}
    key = request("/iot/claim", body=pair_data)["credential"]
    with pytest.raises(RuntimeError, match="HTTP (401|404)"):
        request("/iot/claim", body=pair_data)
    request("/devices/" + pair["id"], admin, company, {"machineId": machine}, "PATCH")
    return pair["id"], key


def test_registration_auth_role_and_tenant_isolation(context):
    email, admin_a, _, company_a, company_b, machine_a, machine_b = context
    assert request("/me", admin_a)["email"] == email
    with pytest.raises(RuntimeError, match="HTTP 401"):
        request("/machines", company=company_a)
    with pytest.raises(RuntimeError, match="HTTP 403"):
        request("/machines", admin_a, company_b)
    with pytest.raises(RuntimeError, match="HTTP 404"):
        request("/machines/" + machine_b, admin_a, company_a)
    with pytest.raises(RuntimeError, match="HTTP 404"):
        request("/machines/" + machine_b + "/readings", admin_a, company_a)
    request("/machines/" + machine_a, admin_a, company_a, {"name": "Renamed pump", "type": "Water pump"}, "PATCH")
    assert request("/machines/" + machine_a, admin_a, company_a)["name"] == "Renamed pump"
    viewer_email, viewer = actor("viewer")
    invite = request("/invitations", admin_a, company_a, {"email": viewer_email, "role": "VIEWER"})
    request("/invitations/accept", viewer, body={"code": invite["code"]})
    assert request("/machines/" + machine_a, viewer, company_a)["id"] == machine_a
    with pytest.raises(RuntimeError, match="HTTP 403"):
        request("/machines", viewer, company_a, {"name": "Forbidden", "type": "Other"})


def test_telemetry_reassignment_idempotency_and_partial_readings(context):
    _, admin, _, company, _, machine, _ = context
    second = request("/machines", admin, company, {"name": "History target", "type": "Gearbox"})["id"]
    device, key = provision(admin, company, machine)
    payload = reading(device, 0, "sensor-disconnect", generator(11))
    with pytest.raises(RuntimeError, match="HTTP 401"):
        request("/iot/telemetry", "wrong", body=payload)
    with pytest.raises(RuntimeError, match="HTTP 400"):
        request("/iot/telemetry", key, body={**payload, "schemaVersion": 40})
    assert not request("/iot/telemetry", key, body=payload)["duplicate"]
    assert request("/iot/telemetry", key, body=payload)["duplicate"]
    request("/devices/" + device, admin, company, {"machineId": second}, "PATCH")
    second_payload = reading(device, 1, "healthy", generator(12))
    request("/iot/telemetry", key, body=second_payload)
    original = request("/machines/" + machine + "/readings", admin, company)
    moved = request("/machines/" + second + "/readings", admin, company)
    archived = next(row for row in original if row["eventId"] == payload["eventId"])
    assert archived["availability"]["sound"] is False and "sound" not in archived
    assert all(row["eventId"] != payload["eventId"] for row in moved)
    assert any(row["eventId"] == second_payload["eventId"] for row in moved)
    assert len(request("/devices/" + device + "/history", admin, company)) == 2
    request("/devices/" + device, admin, company, {"revoke": True}, "PATCH")
    with pytest.raises(RuntimeError, match="HTTP 401"):
        request("/iot/telemetry", key, body=reading(device, 2, "healthy", generator(13)))


def test_calibration_analysis_and_maintenance(context):
    _, admin, _, company, _, _, _ = context
    machine = request("/machines", admin, company, {"name": "Calibration fan", "type": "Industrial fan"})["id"]
    device, key = provision(admin, company, machine)
    session = request(f"/machines/{machine}/calibrations", admin, company, {"mode": "Nominal"})["id"]
    endpoint = f"/calibrations/{session}"
    with pytest.raises(RuntimeError, match="HTTP 422"):
        request(endpoint + "/calculate", admin, company, {})
    rng = generator(21)
    start = datetime.now(timezone.utc) + timedelta(seconds=.2)
    for index in range(15):
        payload = reading(device, index, "healthy", rng, measured=start + timedelta(milliseconds=index * 50))
        request("/iot/telemetry", key, body=payload)
    stats = request(endpoint + "/calculate", admin, company, {})
    assert stats["profiles"]["temperatureC"]["count"] == 15
    request(endpoint + "/approve", admin, company, {})
    result = request(f"/machines/{machine}/analyze", admin, company, {})
    assert result["healthScore"] is not None and result["dataSource"] == "synthetic"
    replacement, _ = provision(admin, company, machine)
    summary = request(f"/machines/{machine}/baseline", admin, company)
    assert summary["state"] == "Recalibration required" and summary["statistics"]["profiles"]["temperatureC"]["count"] == 15
    assert replacement != device
    assert request(f"/machines/{machine}/readings", admin, company)
    task = request("/tasks", admin, company, {"title": "Inspect fan", "priority": "HIGH", "machineId": machine})["id"]
    request("/tasks/" + task, admin, company, {"status": "COMPLETED", "kind": "INSPECTION", "notes": "Mounting inspected"}, "PATCH")
    assert any(row["task_id"] == task for row in request("/records", admin, company))
    request("/machines/" + machine, admin, company, method="DELETE")
    with pytest.raises(RuntimeError, match="HTTP 404"):
        request("/machines/" + machine, admin, company)


def test_offline_and_notification_deduplication(context):
    if os.getenv("RUN_OFFLINE_TEST") != "1":
        pytest.skip("enable the timed offline check explicitly")
    _, admin, _, company, _, _, _ = context
    machine = request("/machines", admin, company, {"name": "Offline test", "type": "Other"})["id"]
    device, key = provision(admin, company, machine)
    request("/iot/telemetry", key, body=reading(device, 1, "healthy", generator(11)))
    time.sleep(int(os.getenv("STALE_SECONDS", "30")) + 31)
    assert next(row for row in request("/devices", admin, company) if row["id"] == device)["connection"] == "Offline"
    def alerts():
        return [row for row in request("/notifications", admin, company)
                if row["resource_id"] == device and row["kind"] == "Device offline"]
    assert len(alerts()) == 1
    time.sleep(31)
    assert len(alerts()) == 1


def test_realtime_rules_and_publication(context):
    if os.getenv("RUN_RTDB_TEST") != "1":
        pytest.skip("requires Firebase Realtime Database emulator")
    _, admin_a, admin_b, company, _, _, _ = context
    machine = request("/machines", admin_a, company, {"name": "Realtime test", "type": "Other"})["id"]
    device, key = provision(admin_a, company, machine)
    request("/realtime-access", admin_a, company, method="POST")
    with pytest.raises(RuntimeError, match="HTTP 403"):
        request("/realtime-access", admin_b, company, method="POST")
    payload = reading(device, 1, "healthy", generator(35))
    request("/iot/telemetry", key, body=payload)
    host = os.environ.get("FIREBASE_DATABASE_EMULATOR_HOST", "127.0.0.1:9000")
    url = f"http://{host}/companies/{company}/devices/{device}/latest.json?"
    query = {"ns": PROJECT + "-default-rtdb"}
    for _ in range(12):
        received = call(url + urlencode({**query, "auth": admin_a}))
        if received:
            break
        time.sleep(.5)
    assert received and received["eventId"] == payload["eventId"]
    with pytest.raises(RuntimeError, match="HTTP (401|403)"):
        call(url + urlencode({**query, "auth": admin_b}))
    with pytest.raises(RuntimeError, match="HTTP (401|403)"):
        call(url + urlencode(query), json.loads('{"eventId":"blocked"}'), method="PUT")


def test_physical_station_id_and_vibration_only_telemetry(context):
    _, admin, _, company, _, _, _ = context
    nonce = uuid.uuid4().hex[:10].upper()
    mac = "02" + nonce
    legacy = "".join(reversed([mac[i:i + 2] for i in range(0, 12, 2)]))
    canonical = "ESP32-" + mac
    machine = request("/machines", admin, company, {"name": "Physical vibration test", "type": "Water pump"})["id"]
    pair = request("/devices", admin, company, {"name": "Physical test monitor"})
    device = pair["id"]
    first = request("/iot/claim", body={"deviceId": device, "code": pair["code"], "hardwareId": legacy})
    replacement = request("/devices/" + device + "/claim-code", admin, company, method="POST")
    second = request("/iot/claim", body={"deviceId": device, "code": replacement["code"], "hardwareId": canonical})
    assert second["credential"] != first["credential"]
    assert next(item for item in request("/devices", admin, company) if item["id"] == device)["hardware_id"] == canonical

    duplicate = request("/devices", admin, company, {"name": "Duplicate physical monitor"})
    with pytest.raises(RuntimeError, match="HTTP 409"):
        request("/iot/claim", body={"deviceId": duplicate["id"], "code": duplicate["code"], "hardwareId": canonical})
    request("/devices/" + device, admin, company, {"machineId": machine}, "PATCH")
    payload = reading(device, 1, "sensor-disconnect", generator(11))
    del payload["temperature"]
    payload["synthetic"] = True  # The registration source must override the payload.
    request("/iot/telemetry", second["credential"], body=payload)
    archived = request("/machines/" + machine + "/readings", admin, company)[0]
    assert archived["synthetic"] is False
    assert archived["availability"] == {"temperature": False, "vibration": True, "sound": False}
    result = request("/machines/" + machine + "/analyze", admin, company, {})
    assert result["condition"] == "Insufficient data"
    assert result["healthScore"] is None


def test_physical_transfer_reserves_hardware_for_destination(context):
    platform_token = os.environ.get("PLATFORM_TEST_TOKEN")
    if not platform_token:
        pytest.skip("requires a platform administrator token for the local emulator")
    _, source_admin, target_admin, source_company, target_company, source_machine, target_machine = context
    hardware = "ESP32-02" + uuid.uuid4().hex[:10].upper()
    source = request("/devices", source_admin, source_company, {"name": "Transfer source"})
    target = request("/devices", target_admin, target_company, {"name": "Transfer destination"})
    claim = {"deviceId": source["id"], "hardwareId": hardware, "code": source["code"]}
    credential = request("/iot/claim", body=claim)["credential"]
    request("/devices/" + source["id"], source_admin, source_company, {"machineId": source_machine}, "PATCH")
    original = reading(source["id"], 1, "sensor-disconnect", generator(23))
    request("/iot/telemetry", credential, body=original)

    transfer = {"sourceDeviceId": source["id"], "targetDeviceId": target["id"]}
    with pytest.raises(RuntimeError, match="HTTP 403"):
        request("/platform/devices/transfer", source_admin, body=transfer)
    with pytest.raises(RuntimeError, match="HTTP 409"):
        request("/platform/devices/transfer", platform_token, body=transfer)
    request("/devices/" + source["id"], source_admin, source_company, {"active": False}, "PATCH")
    request("/platform/devices/transfer", platform_token, body=transfer)
    with pytest.raises(RuntimeError, match="HTTP 401"):
        request("/iot/telemetry", credential, body=original)
    with pytest.raises(RuntimeError, match="HTTP 404"):
        request("/iot/claim", body={**claim, "deviceId": target["id"], "code": target["code"]})

    replacement = request("/devices/" + target["id"] + "/claim-code", target_admin, target_company, method="POST")
    new_claim = {"deviceId": target["id"], "hardwareId": hardware, "code": replacement["code"]}
    request("/devices/" + target["id"], target_admin, target_company, {"machineId": target_machine}, "PATCH")
    new_credential = request("/iot/claim", body=new_claim)["credential"]
    received = reading(target["id"], 1, "healthy", generator(24))
    request("/iot/telemetry", new_credential, body=received)
    source_events = request("/machines/" + source_machine + "/readings", source_admin, source_company)
    target_events = request("/machines/" + target_machine + "/readings", target_admin, target_company)
    assert original["eventId"] in {event["eventId"] for event in source_events}
    assert {event["eventId"] for event in target_events} == {received["eventId"]}


def test_acoustic_profile_is_archived_and_legacy_is_excluded_from_hourly_mean(context):
    _, admin, _, company, _, _, _ = context
    machine = request("/machines", admin, company, {"name": "Microphone upgrade", "type": "Pump"})["id"]
    registration = request("/devices", admin, company, {"name": "Acoustic test monitor"})
    device = registration["id"]
    claim = request("/iot/claim", body={"deviceId": device, "code": registration["code"],
                                      "hardwareId": "audio-test-" + uuid.uuid4().hex})
    request("/devices/" + device, admin, company, {"machineId": machine}, "PATCH")
    rng = generator(31)
    def publish(seq, rms, profile=None):
        payload = reading(device, seq, "healthy", rng)
        payload["sound"] = {"soundRms": rms}
        if profile:
            payload.setdefault("status", {})["acousticProfile"] = profile
        request("/iot/telemetry", claim["credential"], body=payload)
        return payload["eventId"]

    legacy = publish(1, 2e-10)
    corrected = publish(2, .05, "inmp441-stereo-24-v1")
    rows = {row["eventId"]: row for row in request(f"/machines/{machine}/readings", admin, company)}
    assert rows[legacy]["sound"]["soundRms"] == 2e-10
    assert "acousticProfile" not in rows[legacy]["status"]
    assert rows[corrected]["status"]["acousticProfile"] == "inmp441-stereo-24-v1"
    if os.getenv("RUN_FAST_ROLLUP_TEST") == "1":
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            buckets = request("/reports/hourly?machine=" + machine, admin, company)
            if any(bucket["mean_sound"] is not None for bucket in buckets):
                assert [bucket["mean_sound"] for bucket in buckets if bucket["mean_sound"] is not None] == [pytest.approx(.05)]
                break
            time.sleep(1)
        else:
            pytest.fail("Corrected acoustic rollup was not produced")


def test_historical_calibration_and_replay_are_physical_read_only_and_tenant_scoped(context):
    _, admin, other_admin, company, other_company, _, _ = context
    machine = request("/machines", admin, company, {"name": "Historical fixture", "type": "Fan"})["id"]
    pair = request("/devices", admin, company, {"name": "Historical sensor"})
    device = pair["id"]
    key = request("/iot/claim", body={"deviceId": device, "code": pair["code"], "hardwareId": "test-" + device})["credential"]
    request("/devices/" + device, admin, company, {"machineId": machine}, "PATCH")
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(seconds=1)
    times = [start + timedelta(milliseconds=100 * i) for i in range(8)]
    prefix = f"/machines/{machine}"
    payloads = []
    for i, measured in enumerate(times):
        payload = reading(device, i, "healthy", generator(31), measured=measured)
        payload["temperature"]["temperatureC"] = 35 if i < 7 else 46
        payload["eventId"] = str(uuid.uuid4())
        assert not request("/iot/telemetry", key, body=payload)["duplicate"]
        payloads.append(payload)
    query = urlencode({"from": start.isoformat(), "to": times[5].isoformat()})
    historical = prefix + "/calibrations/historical?" + query
    with pytest.raises(RuntimeError, match="HTTP 422"):
        request(historical, admin, company, {"mode": "Nominal"})
    with pytest.raises(RuntimeError, match="HTTP 403"):
        request(historical, other_admin, company, {"mode": "Nominal", "allowDemo": True})
    session = request(historical, admin, company, {"mode": "Nominal", "allowDemo": True})["id"]
    assert request(prefix + "/historical-baselines", admin, company) == []
    request(f"/calibrations/{session}/approve", admin, company, {})
    baseline, = request(prefix + "/historical-baselines", admin, company)
    assert baseline["statistics"]["historical"]["demonstration"]
    assert "soundRms" not in baseline["statistics"]["profiles"]
    assert request(prefix + "/baseline", admin, company)["state"] != "Baseline ready"
    replay_range = {"baseline": session, "from": (times[5] + timedelta(milliseconds=10)).isoformat(),
                    "to": (times[7] + timedelta(milliseconds=10)).isoformat()}
    replay_path = prefix + "/historical-replay?"
    with pytest.raises(RuntimeError, match="HTTP 400"):
        request(replay_path + urlencode({**replay_range, "from": start.isoformat()}), admin, company)
    with pytest.raises(RuntimeError, match="HTTP 404"):
        request(replay_path + urlencode(replay_range), other_admin, other_company)
    before = request(prefix + "/readings", admin, company)
    predictions = request("/predictions?machine=" + machine, admin, company)
    first = request(replay_path + urlencode(replay_range), admin, company)
    assert first["historical"] and first["index"] == 0
    assert [entry["eventId"] for entry in first["timeline"]] == [payload["eventId"] for payload in payloads[6:]]
    assert first["result"]["condition"] == "Normal"
    final = request(replay_path + urlencode({**replay_range, "event": payloads[7]["eventId"]}), admin, company)
    assert final["index"] == 1 and final["result"]["healthScore"] < first["result"]["healthScore"]
    assert final["result"]["faultRisk"]["reason"]
    assert request(prefix + "/readings", admin, company) == before
    assert request("/predictions?machine=" + machine, admin, company) == predictions
