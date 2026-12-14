"""Experimental condition monitoring using measured features only."""
from datetime import datetime
import math

import numpy as np
import pandas as pd
from scipy import stats
from sklearn.ensemble import IsolationForest

MODEL_VERSION = "statistical-1.1"
REQUIRED_METRICS = {"temperatureC", "vibrationRms"}
METRICS = {
    "temperatureC": ("temperature", "Suspected overheating", "Inspect cooling and ventilation."),
    "vibrationRms": ("vibration", "Excessive vibration", "Inspect mounting, alignment and bearings."),
    "soundRms": ("sound", "Abnormal acoustic behaviour", "Investigate unusual acoustic patterns and lubrication."),
}
MIN_SAMPLES = 12
HORIZON_MINUTES = 24 * 60


def measured(row, metric):
    group = row.get(METRICS[metric][0])
    value = group.get(metric) if isinstance(group, dict) else None
    if isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value):
        return value
    return None


def sources(readings):
    return {"synthetic" if row.get("synthetic") is True else "device" for row in readings}


def series(readings, metric):
    samples = {}
    for row in readings:
        value = measured(row, metric)
        if value is not None:
            time = datetime.fromisoformat(row["measuredAt"].replace("Z", "+00:00")).timestamp()
            samples[time] = float(value)
    return sorted(samples.items())


def calibrate(readings):
    batch_sources = sources(readings)
    if len(batch_sources) > 1:
        raise ValueError("Calibration requires readings from a single data source")
    profiles = {}
    floors = {"temperatureC": 0.25, "vibrationRms": 0.015, "soundRms": 0.005}
    for metric, floor in floors.items():
        values = np.array([value for _, value in series(readings, metric)])
        if len(values) < MIN_SAMPLES:
            continue
        mean, std = np.mean(values), np.std(values, ddof=1)
        profiles[metric] = {
            "count": len(values), "mean": float(mean), "std": float(std),
            "scale": float(max(std, floor)), "median": float(np.median(values)),
            "p05": float(np.percentile(values, 5)), "p95": float(np.percentile(values, 95)),
            "upper": float(mean + 4 * max(std, floor)),
        }
    if not REQUIRED_METRICS.issubset(profiles):
        raise ValueError("Collect at least 12 healthy temperature and vibration samples")
    features = []
    axes = list(profiles)
    for row in readings:
        values = [measured(row, metric) for metric in axes]
        if all(v is not None for v in values):
            features.append(values)
    frequencies = {}
    for group in ("vibration", "sound"):
        values = [r.get(group, {}).get("frequencyHz") for r in readings]
        values = [v for v in values if isinstance(v, (int, float))]
        if values:
            frequencies[group] = float(np.median(values))
    return {"profiles": profiles, "axes": axes, "samples": features[-500:], "medianFrequencyHz": frequencies,
            "dataSource": next(iter(batch_sources))}


def forecast(samples, upper, current):
    output = {"horizonMinutes": HORIZON_MINUTES, "threshold": upper}
    if current >= upper:
        return {**output, "status": "Threshold already exceeded", "minutes": 0}
    if len(samples) < MIN_SAMPLES or samples[-1][0] - samples[0][0] < 45:
        return {**output, "status": "Insufficient historical data"}
    samples = samples[-120:]
    x = (np.asarray([time for time, _ in samples]) - samples[-1][0]) / 60
    raw = np.asarray([value for _, value in samples])
    y = pd.Series(raw).rolling(3, min_periods=1).median().to_numpy()
    fit = stats.linregress(x, y)
    if fit.slope <= 0 or fit.pvalue > .01 or fit.rvalue ** 2 < .65:
        return {**output, "status": "No supported upward trend"}
    minutes = (upper - fit.intercept) / fit.slope
    if minutes < 0:
        return {**output, "status": "Estimate conflicts with latest reading"}
    if minutes > HORIZON_MINUTES:
        return {**output, "status": "No threshold crossing projected within horizon"}
    half = stats.t.ppf(.975, len(x) - 2) * fit.stderr
    bounds = None
    if fit.slope > half:
        gap = upper - fit.intercept
        bounds = [round(gap / (fit.slope + half), 2), round(gap / (fit.slope - half), 2)]
    return {**output, "status": "Potential threshold crossing", "minutes": round(minutes, 2),
            "slopeIntervalMinutes": bounds, "trendPerMinute": round(fit.slope, 5),
            "rSquared": round(fit.rvalue ** 2, 3)}


def analyze(readings, baseline, thresholds):
    result = {"experimental": True, "modelVersion": MODEL_VERSION, "healthScore": None,
              "condition": "Insufficient data", "suspected": [], "evidence": {}, "actions": [],
              "dataSource": "synthetic" if readings and readings[-1].get("synthetic") else "device"}
    if len(sources(readings)) > 1:
        return {**result, "dataSource": "mixed"}
    if not readings:
        return result
    current = readings[-1]
    profiles = baseline["profiles"] if baseline else {}
    required = REQUIRED_METRICS | profiles.keys()
    if any(measured(current, metric) is None for metric in required):
        if not baseline:
            return result
        return {**result, "evidence": {metric: {"available": measured(current, metric) is not None}
                                      for metric in sorted(required)}}
    if not REQUIRED_METRICS.issubset(profiles) or baseline.get("dataSource", result["dataSource"]) != result["dataSource"]:
        return {**result, "condition": "Uncalibrated"}
    points = {}
    penalties = []
    for metric, profile in profiles.items():
        _, label, action = METRICS[metric]
        value = measured(current, metric)
        upper = thresholds.get(metric, profile["upper"])
        samples = series(readings, metric)
        z = (value - profile["mean"]) / profile["scale"]
        persistent = sum(sample > upper for _, sample in samples[-5:]) >= 3
        projection = forecast(samples, upper, value)
        points[metric] = value
        penalties.append(min(45, max(0, z - 1) * 5 + (10 if persistent else 0)
                             + (8 if projection["status"] == "Potential threshold crossing" else 0)))
        result["evidence"][metric] = {"available": True, "value": value, "deviation": round(z, 2),
                                      "persistent": persistent, "forecast": projection}
        if value >= upper or z >= 3:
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
                and item.get("forecast", {}).get("minutes") == 0]
    projected = any(isinstance(item, dict) and item.get("forecast", {}).get("status") == "Potential threshold crossing"
                    for item in result["evidence"].values())
    if projected and not result["actions"]:
        result["actions"].append("Schedule an inspection and verify the rising sensor trend.")
    result["condition"] = ("Critical" if any(item["persistent"] for item in exceeded) or score < 40
                           else "Warning" if exceeded or score < 70
                           else "Inspection recommended" if projected or result["suspected"] or score < 90
                           else "Healthy")
    return result
