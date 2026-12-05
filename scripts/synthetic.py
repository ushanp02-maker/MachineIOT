"""Reproducible, measurement-only telemetry. Scenario labels stay in the caller."""
from datetime import datetime, timezone
from math import sin
import random
import uuid

SCENARIOS = (
    "healthy", "overheating", "vibration", "sound", "combined", "sudden",
    "intermittent", "recovery", "sensor-disconnect", "device-disconnect",
)


def reading(device_id, step, scenario, rng, *, rate=1.0, baseline=(36.0, .32, .08), measured=None):
    if scenario == "device-disconnect":
        return None
    temperature, vibration, sound = baseline
    drift = step * rate
    if scenario in ("overheating", "combined"):
        temperature += drift * .035
    if scenario in ("vibration", "combined"):
        vibration += drift * .0016
    if scenario in ("sound", "combined"):
        sound += drift * .0004
    if scenario == "sudden" and step >= 30:
        temperature += 6
        vibration += .12
    if scenario == "intermittent" and step % 20 < 4:
        vibration += .16
        sound += .04
    if scenario == "recovery":
        temperature += max(0, 6 - drift * .08)
        vibration += max(0, .14 - drift * .002)
    temperature += rng.gauss(0, .045) + .03 * sin(step / 5)
    vibration = max(.001, vibration + rng.gauss(0, .006))
    sound = max(.001, sound + rng.gauss(0, .0018))
    rounded = lambda n: round(n, 6)
    result = {
        "deviceId": device_id, "eventId": str(uuid.UUID(int=rng.getrandbits(128), version=4)),
        "sequence": step, "schemaVersion": 1,
        "measuredAt": (measured or datetime.now(timezone.utc)).isoformat().replace("+00:00", "Z"),
        "temperature": {"temperatureC": rounded(temperature)},
        "vibration": {"vibrationRms": rounded(vibration), "peak": rounded(vibration * 1.8), "frequencyHz": 49.5},
        "status": {"firmware": "demo-1.0", "rssi": -48},
    }
    if scenario != "sensor-disconnect":
        result["sound"] = {"soundRms": rounded(sound), "peak": rounded(sound * 2.4), "frequencyHz": 241.0}
    return result


def generator(seed):
    return random.Random(seed)
