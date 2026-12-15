"""Opt-in smoke test for a configured cloud Firebase project and disposable company."""
from datetime import datetime, timezone
import os
import time
from urllib.parse import urlencode
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import json
from uuid import uuid4

import pytest

from demo import APIError, call

pytestmark = pytest.mark.skipif(os.getenv("RUN_FIREBASE_CLOUD_TEST") != "1",
                                reason="requires an explicitly configured cloud Firebase test company")


def test_cloud_auth_and_realtime_tenant_boundary():
    assert os.environ["FIREBASE_MODE"] == "cloud"
    assert not any(key in os.environ for key in ("FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_DATABASE_EMULATOR_HOST"))
    api = os.environ.get("API_URL", "http://localhost:8086") + "/api"
    database = os.environ["FIREBASE_DATABASE_URL"].rstrip("/")
    sign_in = "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?" + urlencode(
        {"key": os.environ["VITE_FIREBASE_API_KEY"]})

    def sign_in_as(role):
        return call(sign_in, {"email": os.environ[f"CLOUD_TEST_{role}_EMAIL"],
                              "password": os.environ[f"CLOUD_TEST_{role}_PASSWORD"],
                              "returnSecureToken": True})["idToken"]

    def database_request(url, method="GET", body=None):
        request = Request(url, None if body is None else json.dumps(body).encode(), method=method)
        try:
            with urlopen(request, timeout=10) as response:
                return json.load(response)
        except HTTPError as error:
            raise APIError(error.code, f"Realtime Database request returned HTTP {error.code}") from None

    member, outsider = sign_in_as("MEMBER"), sign_in_as("OUTSIDER")
    company = os.environ["CLOUD_TEST_COMPANY"]
    device = os.environ["CLOUD_TEST_DEVICE_ID"]
    event = str(uuid4())
    profile = call(api + "/me", token=member)
    assert any(item["id"] == company for item in profile["memberships"])
    with pytest.raises(APIError) as denied:
        call(api + "/realtime-access", token=outsider, company=company, method="POST")
    assert denied.value.status == 403

    call(api + "/iot/telemetry", {
        "deviceId": device, "eventId": event, "sequence": 1, "schemaVersion": 1,
        "measuredAt": datetime.now(timezone.utc).isoformat(), "temperature": {"temperatureC": 30},
    }, token=os.environ["CLOUD_TEST_DEVICE_CREDENTIAL"])
    call(api + "/realtime-access", token=member, company=company, method="POST")
    latest = f"{database}/companies/{company}/devices/{device}/latest.json"
    member_url = latest + "?" + urlencode({"auth": member})
    for _ in range(20):
        observed = database_request(member_url)
        if observed and observed["eventId"] == event:
            break
        time.sleep(1)
    else:
        pytest.fail("Cloud live publication did not reach Firebase")
    for url, method, body in [
        (latest, "GET", None),
        (latest + "?" + urlencode({"auth": outsider}), "GET", None),
        (member_url, "PUT", {"eventId": "should-be-denied"}),
        (f"{database}/archive/{company}.json?" + urlencode({"auth": member}), "GET", None),
    ]:
        with pytest.raises(APIError) as denied:
            database_request(url, method, body)
        assert denied.value.status in (401, 403)
