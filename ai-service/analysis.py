"""Experimental condition monitoring using measured features only."""
from datetime import datetime
import math
import os

import numpy as np
from sklearn.ensemble import IsolationForest

from degradation import MODEL_VERSION, MIN_TREND_SECONDS, characterize, estimate
METRICS = {
    "temperatureC": ("temperature", "Suspected overheating", "Inspect cooling and ventilation."),
    "vibrationRms": ("vibration", "Excessive vibration", "Inspect mounting, alignment and bearings."),
    "soundRms": ("sound", "Abnormal acoustic behaviour", "Investigate unusual acoustic patterns and lubrication."),
}
MIN_SAMPLES = max(6, int(os.getenv("BASELINE_MIN_SAMPLES", "12")))
MIN_BASELINE_SECONDS = max(0, int(os.getenv("BASELINE_MIN_SECONDS", "55")))
BASELINE_VERSION = "robust-2"
ACOUSTIC_PROFILE = "inmp441-stereo-24-v1"
HORIZON_MINUTES = 24 * 60


def current_acoustics(row):
    return row.get("synthetic") is True or (row.get("status") or {}).get("acousticProfile") == ACOUSTIC_PROFILE


def measured(row, metric):
    if metric == "soundRms" and not current_acoustics(row):
        return None
    group = row.get(METRICS[metric][0])
    value = group.get(metric) if isinstance(group, dict) else None
    if isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value):
        return value
    return None


def sources(readings):
    return {"synthetic" if row.get("synthetic") is True else "device" for row in readings}


def reading_time(row):
    return datetime.fromisoformat(row["measuredAt"].replace("Z", "+00:00")).timestamp()


def series(readings, metric):
    samples = {}
    for row in readings:
        value = measured(row, metric)
        if value is not None:
            time = reading_time(row)
            samples[time] = float(value)
    return sorted(samples.items())


def calibrate(readings, *, minimum=MIN_SAMPLES, duration=MIN_BASELINE_SECONDS, optional_acoustic=False):
    batch_sources = sources(readings)
    if len(batch_sources) > 1:
        raise ValueError("Calibration requires readings from a single data source")
    profiles = {}
    floors = {"temperatureC": 0.25, "vibrationRms": 0.015, "soundRms": 0.005}
    for metric, floor in floors.items():
        observed = series(readings, metric)
        if len(observed) < minimum or observed[-1][0] - observed[0][0] < duration:
            continue
        values = np.array([value for _, value in observed])
        mean, std = np.mean(values), np.std(values, ddof=1)
        median = float(np.median(values))
        mad = float(np.median(abs(values - median))) * 1.4826
        scale = max(mad, floor)
        edge = max(3, len(values) // 4)
        shift = abs(np.median(values[-edge:]) - np.median(values[:edge]))
        early = values[:edge]
        early_scale = max(floor, 1.4826 * np.median(abs(early - np.median(early))))
        if shift > 4 * early_scale or np.mean(abs(values - median) > 6 * scale) > .08:
            if optional_acoustic and metric == "soundRms":
                continue
            raise ValueError("Calibration contains drift or outliers. Collect a stable normal operating window.")
        profiles[metric] = {
            "count": len(values), "mean": float(mean), "std": float(std), "robustScale": scale,
            "scale": scale, "median": median, "lower": median - 3 * scale,
            "p05": float(np.percentile(values, 5)), "p95": float(np.percentile(values, 95)),
            "upper": median + 3 * scale,
        }
    if not profiles:
        raise ValueError(f"Collect at least {minimum} normal samples over {duration} seconds for a sensor")
    features = []
    axes = list(profiles)
    for row in readings:
        values = [measured(row, metric) for metric in axes]
        if all(v is not None for v in values):
            features.append(values)
    frequencies = {}
    for group in ("vibration", "sound"):
        values = [r.get(group, {}).get("frequencyHz") for r in readings if group != "sound" or (current_acoustics(r) and (not optional_acoustic or "soundRms" in profiles))]
        values = [v for v in values if isinstance(v, (int, float))]
        if values:
            frequencies[group] = float(np.median(values))
    return {"profiles": profiles, "axes": axes, "samples": features[-500:], "medianFrequencyHz": frequencies,
            "dataSource": next(iter(batch_sources)), "baselineVersion": BASELINE_VERSION,
            **({"acousticProfile": ACOUSTIC_PROFILE} if "soundRms" in profiles and "device" in batch_sources else {}),
            "learningStart": min(readings, key=reading_time)["measuredAt"],
            "learningEnd": max(readings, key=reading_time)["measuredAt"]}


def analyze(readings, baseline, thresholds):
    result = {"experimental": True, "modelVersion": MODEL_VERSION, "healthScore": None,
              "condition": "Insufficient data", "suspected": [], "evidence": {}, "actions": [],
              "dataSource": "synthetic" if readings and readings[-1].get("synthetic") else "device",
              "faultRisk": {"experimental": True, "risk": "Insufficient data", "window": None, "contributors": []}}
    if len(sources(readings)) > 1:
        return {**result, "dataSource": "mixed"}
    if not readings:
        return result
    current = readings[-1]
    profiles = baseline["profiles"] if baseline else {}
    if result["dataSource"] == "device":
        result["acousticProfile"] = ACOUSTIC_PROFILE
        if not baseline or baseline.get("acousticProfile") != ACOUSTIC_PROFILE:
            profiles = {key: profile for key, profile in profiles.items() if key != "soundRms"}
    required = profiles.keys()
    if required and all(measured(current, metric) is None for metric in required):
        if not baseline:
            return result
        return {**result, "evidence": {metric: {"available": measured(current, metric) is not None}
                                      for metric in sorted(required)}}
    if not profiles or baseline.get("dataSource", result["dataSource"]) != result["dataSource"]:
        return {**result, "condition": "Insufficient data"}
    points = {}
    penalties = []
    for metric, profile in profiles.items():
        _, label, action = METRICS[metric]
        value = measured(current, metric)
        if value is None:
            result["evidence"][metric] = {"available": False}
            continue
        upper = thresholds.get(metric, profile["upper"])
        samples = series(readings, metric)
        signal = characterize(samples, profile)
        z = signal["deviation"]
        persistent = sum(sample > upper for _, sample in samples[-5:]) >= 3
        points[metric] = value
        penalty = min(45, max(0, abs(z) - 1) * 5 + (10 if persistent else 0))
        penalties.append(penalty)
        result["evidence"][metric] = {**signal, "available": True, "value": value, "persistent": persistent,
                                      "thresholdExceeded": value >= upper, "scorePenalty": round(penalty, 1),
                                      "trendReady": len(samples) >= 12 and samples[-1][0] - samples[-120:][0][0] >= MIN_TREND_SECONDS}
        if value >= upper or abs(z) >= 3:
            result["suspected"].append(label)
            result["actions"].append(action)
    axes = baseline.get("axes", [])
    samples = baseline.get("samples", [])
    if axes and len(samples) >= 40 and all(metric in points for metric in axes):
        forest = IsolationForest(n_estimators=64, contamination=.05, random_state=42)
        forest.fit(np.asarray(samples))
        if forest.predict([[points[metric] for metric in axes]])[0] == -1:
            result["evidence"]["multivariateAnomaly"] = True
            penalties.append(10)
            if not result["suspected"]:
                result["suspected"].append("Unknown anomaly")
                result["actions"].append("Inspect the machine and verify sensor placement.")
    if len(result["suspected"]) > 1:
        result["suspected"].insert(0, "Combined deterioration")
    score = max(0, round(100 - sum(penalties)))
    result["healthScore"] = score
    exceeded = [item for item in result["evidence"].values() if isinstance(item, dict)
                and item.get("thresholdExceeded")]
    result["faultRisk"] = estimate({key: item for key, item in result["evidence"].items() if isinstance(item, dict)})
    elevated = result["faultRisk"]["risk"] == "Elevated"
    if elevated and not result["actions"]:
        result["actions"].append("Schedule an inspection and verify the rising sensor trends.")
    result["condition"] = ("Critical" if any(item["persistent"] for item in exceeded) or score < 40
                           else "Warning" if exceeded or elevated or result["suspected"] or score < 90
                           else "Normal")
    result["scoreExplanation"] = "100 minus available-sensor deviation penalties and a 10-point joint anomaly penalty when flagged."
    return result
