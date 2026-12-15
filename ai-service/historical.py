"""Select archived stable candidates without treating stability as proof of health."""
from collections import defaultdict

import math

import numpy as np

from analysis import MIN_BASELINE_SECONDS, calibrate, measured, reading_time

PRIMARY = {"temperatureC": .25, "vibrationRms": .015}


def candidate(window, minimum, duration):
    active = {metric: floor for metric, floor in PRIMARY.items()
              if sum(measured(row, metric) is not None for row in window) >= minimum}
    if not active:
        return None
    reject = set()
    for metric, floor in active.items():
        pairs = [(i, measured(row, metric)) for i, row in enumerate(window) if measured(row, metric) is not None]
        values = np.array([value for _, value in pairs])
        center = np.median(values)
        scale = max(floor, 1.4826 * np.median(abs(values - center)))
        reject.update(index for index, value in pairs if abs(value - center) > 6 * scale)
    if len(reject) > len(window) // 5:
        return None
    retained = [row for index, row in enumerate(window) if index not in reject]
    if len(retained) < minimum:
        return None
    moments = [reading_time(row) for row in retained]
    if max(np.diff(moments), default=0) > max(30, 5 * np.median(np.diff(moments))):
        return None
    try:
        baseline = calibrate(retained, minimum=minimum, duration=duration, optional_acoustic=True)
    except ValueError:
        return None
    profiles = {key: profile for key, profile in baseline["profiles"].items() if key in PRIMARY}
    if not profiles:
        return None
    # Prefer coverage of both primary signals, then lower dispersion in sensor-specific units.
    score = (len(profiles), -sum(profile["robustScale"] / PRIMARY[key] for key, profile in profiles.items()),
             min(profile["count"] for profile in profiles.values()))
    provenance = {"kind": "historical", "demonstration": minimum == 6, "minimumSamples": minimum,
                  "candidateSamples": len(window), "retainedSamples": len(retained), "excludedOutliers": len(reject)}
    return score, {**baseline, "historical": provenance, "deviceId": retained[0]["deviceId"]}


def historical_baseline(readings, allow_demo=False):
    by_device = defaultdict(dict)
    for row in readings:
        if row.get("synthetic") is not False:
            raise ValueError("Historical calibration requires physical readings.")
        by_device[row["deviceId"]][reading_time(row)] = row
    for minimum in (12, 6) if allow_demo else (12,):
        best = None
        for observations in by_device.values():
            moments = sorted(observations)
            if len(moments) < minimum:
                continue
            rows = [observations[when] for when in moments]
            duration = MIN_BASELINE_SECONDS if minimum == 12 else 0
            sizes = {minimum, minimum + 4, minimum * 2, minimum * 4}
            if duration:
                cadence = np.median(np.diff(moments))
                duration_size = max(minimum, math.ceil(duration / cadence) + 1)
                sizes.update({min(len(rows), duration_size), min(len(rows), math.ceil(duration_size * 1.25))})
            for size in sorted(sizes):
                last = len(rows) - size
                if last < 0:
                    continue
                for start in sorted(set(range(0, last + 1, max(1, size // 8))) | {last}):
                    if moments[start + size - 1] - moments[start] < duration:
                        continue
                    found = candidate(rows[start:start + size], minimum, duration)
                    if found and (best is None or found[0] > best[0]):
                        best = found
        if best:
            return best[1]
    raise ValueError("No stable physical temperature or vibration window met the selected sample requirements. Choose a wider normal-operation range.")
