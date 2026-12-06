"""Provision two isolated demo companies, then publish through the physical-device API."""
import argparse
import json
import os
from pathlib import Path
import secrets
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from synthetic import SCENARIOS, generator, reading

class APIError(RuntimeError):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


DEFAULT_STATE = Path(".demo.local.json")
BASE = os.getenv("API_URL", "http://localhost:8086") + "/api"
AUTH = "http://" + os.getenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
PROJECT = os.getenv("FIREBASE_PROJECT", "demo-machineiot")
IDENTITY = AUTH + "/identitytoolkit.googleapis.com/v1/accounts:"
EMAILS = ("admin@forge.example", "admin@harbor.example")


def call(url, body=None, *, token=None, company=None, method=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if company:
        headers["X-Company"] = company
    request = Request(url, None if body is None else json.dumps(body).encode(), headers, method=method)
    try:
        with urlopen(request, timeout=20) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except HTTPError as error:
        raise APIError(error.code, f"{request.get_method()} {url}: HTTP {error.code} {error.read().decode()}") from error


def identity(action, payload):
    return call(IDENTITY + action + "?key=machineiot-emulator", payload)


def login(email, password):
    return identity("signInWithPassword", {"email": email, "password": password, "returnSecureToken": True})["idToken"]


def verified_user(email, password):
    identity("signUp", {"email": email, "password": password, "returnSecureToken": True})
    identity("sendOobCode", {"requestType": "VERIFY_EMAIL", "idToken": login(email, password)})
    codes = call(f"{AUTH}/emulator/v1/projects/{PROJECT}/oobCodes")["oobCodes"]
    code = next(item["oobCode"] for item in reversed(codes) if item.get("email") == email)
    identity("update", {"oobCode": code})
    return login(email, password)


def provision(path):
    if not PROJECT.startswith("demo-") or not AUTH.startswith(("http://127.0.0.1:", "http://localhost:")):
        raise SystemExit("Provisioning requires a local Firebase demo project")
    if path.exists():
        raise SystemExit(f"{path} already exists. Use publish or a fresh emulator/database.")
    password = os.environ.get("DEMO_PASSWORD") or secrets.token_urlsafe(15)
    state = {"password": password, "companies": []}
    examples = (
        ("Forge Industries", [("Press Drive A", "Electric motor", "Assembly Hall", [37, .38, .08]),
                              ("Cooling Pump B", "Water pump", "Utility Room", [33, .27, .06]),
                              ("Extraction Fan C", "Industrial fan", "Bay 2", [40, .44, .11])]),
        ("Harbor Works", [("Dock Conveyor", "Conveyor", "Warehouse 1", [32, .39, .09]),
                          ("Air Compressor", "Compressor", "Plant Room", [42, .50, .13])]),
    )
    for email, (name, assets) in zip(EMAILS, examples):
        token = verified_user(email, password)
        company = call(BASE + "/companies", {"name": name}, token=token)["id"]
        group = {"id": company, "email": email, "devices": []}
        state["companies"].append(group)
        for asset, kind, location, baseline in assets:
            machine = call(BASE + "/machines", {"name": asset, "type": kind, "location": location,
                                                "operatingStatus": "In service"}, token=token, company=company)["id"]
            pair = call(BASE + "/devices", {"name": asset + " sensor", "synthetic": True}, token=token, company=company)
            device = pair["id"]
            credentials = call(BASE + "/iot/claim", {"deviceId": device, "code": pair["code"], "hardwareId": "demo-" + device})
            call(BASE + f"/devices/{device}", {"machineId": machine}, method="PATCH", token=token, company=company)
            group["devices"].append({"id": device, "credential": credentials["credential"], "machine": machine,
                                     "name": asset, "baseline": baseline})
        first = group["devices"][0]
        call(BASE + "/tasks", {"machineId": first["machine"], "title": "Inspect mounting and sensor attachment",
                               "priority": "NORMAL"}, token=token, company=company)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as handle:
        json.dump(state, handle, indent=2)
    print(f"Created {', '.join(EMAILS)}. Credentials are in {path}; keep that file local.")


def submit_reading(payload, credential, interval):
    for attempt in range(4):
        try:
            call(BASE + "/iot/telemetry", payload, token=credential)
            return
        except APIError as error:
            if error.status not in (429, 502, 503, 504):
                raise
            failure = error
        except (URLError, TimeoutError) as error:
            failure = error
        if attempt == 3:
            raise failure
        print("Telemetry temporarily unavailable. Retrying the same event.", flush=True)
        time.sleep(max(1, min(10, interval)))


def publish(state, interval, scenario, target, rate, seed, calibrate_first, count, stop_file=None, ready_file=None):
    def stopping():
        return stop_file is not None and stop_file.exists()

    rng = generator(seed)
    devices = []
    for group in state["companies"]:
        for device in group["devices"]:
            if target and target not in (device["id"], device["name"]):
                continue
            devices.append((group, device))
    if not devices:
        raise SystemExit("No matching demo device")
    sessions = {}
    if calibrate_first:
        for group, device in devices:
            token = login(group["email"], state["password"])
            session = call(BASE + f"/machines/{device['machine']}/calibrations", {"mode": "Synthetic nominal load"},
                           token=token, company=group["id"])["id"]
            sessions[device["id"]] = session
    step = 0
    while (count == 0 or step < count) and not stopping():
        for index, (group, device) in enumerate(devices):
            if stopping():
                return
            chosen = "healthy" if calibrate_first and step < 13 else scenario
            if not target and index > 0:
                chosen = "healthy"
            reading_step = max(0, step - 13) if calibrate_first and step >= 13 else step
            payload = reading(device["id"], reading_step, chosen, rng, rate=rate, baseline=device["baseline"])
            if payload:
                # Add a run identifier so deterministic measurements can be published across successive processes.
                payload["eventId"] = str(uuid.uuid4())
                payload["sequence"] = step
                submit_reading(payload, device["credential"], interval)
            if calibrate_first and step == 12:
                token = login(group["email"], state["password"])
                endpoint = BASE + f"/calibrations/{sessions[device['id']]}"
                call(endpoint + "/calculate", {}, token=token, company=group["id"])
                call(endpoint + "/approve", {}, token=token, company=group["id"])
                print(f"Baseline approved for {device['name']}", flush=True)
        step += 1
        if step == 1 and ready_file is not None:
            ready_file.touch()
        if count == 0 or step < count:
            deadline = time.monotonic() + interval
            while not stopping() and (remaining := deadline - time.monotonic()) > 0:
                time.sleep(min(remaining, 0.25))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("seed", "publish"))
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--interval", type=float, default=5)
    parser.add_argument("--scenario", choices=SCENARIOS, default="combined")
    parser.add_argument("--target")
    parser.add_argument("--rate", type=float, default=1)
    parser.add_argument("--seed", type=int, default=2107)
    parser.add_argument("--calibrate", action="store_true")
    parser.add_argument("--stop-file", type=Path, help="Finish the current request and stop when this file appears")
    parser.add_argument("--ready-file", type=Path, help="Create a marker after the first telemetry cycle")
    parser.add_argument("--count", type=int, default=0, help="Stop after this many cycles; zero runs continuously")
    args = parser.parse_args()
    if args.action == "seed":
        provision(args.state)
    else:
        publish(json.loads(args.state.read_text()), args.interval, args.scenario, args.target, args.rate,
                args.seed, args.calibrate, args.count, args.stop_file, args.ready_file)


if __name__ == "__main__":
    main()
