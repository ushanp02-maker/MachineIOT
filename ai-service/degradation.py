"""Experimental degradation model for sustained multi-sensor deterioration."""
import math

import numpy as np
from scipy.stats import theilslopes

MODEL_VERSION = "degradation-sim-1"
MIN_TREND_SECONDS = 180
HORIZON_MINUTES = 60


def characterize(samples, profile):
    """Summarize the present and trailing window without future observations."""
    times, values = map(np.asarray, zip(*samples[-120:]))
    deviations = (values - profile.get("median", profile["mean"])) / profile["scale"]
    high = deviations > 2
    episodes = int(high[0]) + int(np.sum(high[1:] & ~high[:-1]))
    current = float(deviations[-1])
    result = {"deviation": round(current, 2), "persistence": round(float(np.mean(high)), 2),
              "episodes": episodes, "slope": None}
    if len(values) >= 12 and times[-1] - times[0] >= MIN_TREND_SECONDS:
        slope, _, lower, _ = theilslopes(deviations, (times - times[0]) / 60, .90)
        if math.isfinite(slope) and lower > 0:
            result["slope"] = float(slope)
    return result


def estimate(evidence):
    """Simulate cumulative joint stress; abstain when a window is unsupported."""
    available = {key: item for key, item in evidence.items() if item.get("available")}
    active = {key: item for key, item in available.items()
              if item["slope"] is not None and item["deviation"] >= 1.5 and item["persistence"] >= .25}
    result = {"experimental": True, "horizonMinutes": HORIZON_MINUTES,
              "risk": "Low", "window": None, "contributors": list(active)}
    if len(available) < 2 or not any(item.get("trendReady") for item in available.values()):
        return {**result, "risk": "Insufficient data", "reason": "A fault window needs at least two available parameters and enough time-series history to estimate trends."}
    if len(active) < 2:
        return {**result, "risk": "Elevated" if active else "Low",
                "reason": "Fewer than two parameters show corroborating, sustained deterioration."}
    # Each scenario varies the continuation of the observed trends and the damage budget.
    # Stress accumulates over time from simultaneous departures and recurring excursions.
    crossings = []
    for continuation in (.5, .75, 1, 1.25):
        for budget in (10, 15, 20, 30, 40):
            damage = 0.0
            for minute in range(1, HORIZON_MINUTES + 1):
                load = np.array([max(0, min(12, x["deviation"] + minute * continuation * x["slope"]) - 1)
                                 for x in active.values()])
                recurrence = np.mean([min(.4, .08 * x["episodes"]) for x in active.values()])
                damage += .025 * float(np.mean(load ** 2)) + .035 * float(np.prod(np.sort(load)[-2:])) + recurrence
                if damage >= budget:
                    crossings.append(minute)
                    break
    if len(crossings) < 16:
        return {**result, "risk": "Elevated", "reason": "The experimental scenarios do not support a consistent window within the forecast horizon."}
    lo, hi = np.quantile(crossings, [.1, .9])
    return {**result, "risk": "Elevated", "window": {"fromMinutes": math.floor(lo), "toMinutes": math.ceil(hi)},
            "scenarioCoverage": len(crossings) / 20}
