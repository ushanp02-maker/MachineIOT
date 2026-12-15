from datetime import datetime, timedelta, timezone

import pytest
from analysis import analyze, calibrate
from degradation import characterize, estimate


def samples(count, slope=0):
    start = datetime(2025, 1, 1, tzinfo=timezone.utc)
    return [
        {"measuredAt": (start + timedelta(seconds=i * 5)).isoformat(),
         "temperature": {"temperatureC": 34 + i * slope},
         "vibration": {"vibrationRms": .3}, "synthetic": True}
        for i in range(count)
    ]


def test_baseline_requires_observation_duration_and_rejects_drift():
    with pytest.raises(ValueError, match="Collect"):
        calibrate(samples(11))
    with pytest.raises(ValueError, match="drift"):
        calibrate(samples(30, 1))
    assert calibrate(samples(20))["baselineVersion"] == "robust-2"


def test_missing_sensor_and_single_sensor_assessment():
    batch = samples(20)
    baseline = calibrate(batch)
    for reading in batch:
        del reading["temperature"]
    result = analyze(batch, baseline, {})
    assert result["condition"] == "Normal"
    assert result["healthScore"] == 100
    assert result["evidence"]["temperatureC"] == {"available": False}
    assert result["faultRisk"]["window"] is None
    assert set(calibrate(batch)["profiles"]) == {"vibrationRms"}


def test_current_abnormality_remains_distinct_from_forecast():
    result = analyze(samples(20, 1), calibrate(samples(24)), {})
    assert result["condition"] == "Critical"
    assert result["evidence"]["temperatureC"]["thresholdExceeded"]
    assert result["faultRisk"]["window"] is None


def test_combined_rising_signals_yield_an_experimental_window():
    profile = {"mean": 0, "median": 0, "scale": 1}
    one = characterize([(i * 15, i * .25) for i in range(25)], profile)
    one.update(available=True, trendReady=True)
    assert estimate({"vibration": one})["window"] is None
    result = estimate({"vibration": one, "temperature": one})
    assert result["experimental"] and result["risk"] == "Elevated"
    assert 0 < result["window"]["fromMinutes"] <= result["window"]["toMinutes"] <= 60


def test_source_mismatch_and_mixed_calibration():
    synthetic = samples(20)
    physical = [{**reading, "synthetic": False} for reading in synthetic]
    with pytest.raises(ValueError, match="single data source"):
        calibrate([*synthetic, *physical])
    assert analyze(physical, calibrate(synthetic), {})["healthScore"] is None
    assert analyze([*synthetic, *physical], calibrate(physical), {})["dataSource"] == "mixed"
    assert analyze(physical, calibrate(physical), {})["condition"] == "Normal"


def test_corrected_acoustics_do_not_mix_with_legacy_capture_or_baselines():
    from analysis import ACOUSTIC_PROFILE

    legacy = [{**row, "synthetic": False, "sound": {"soundRms": 2e-10}} for row in samples(20)]
    corrected = [{**row, "status": {"acousticProfile": ACOUSTIC_PROFILE}, "sound": {"soundRms": .05}}
                 for row in legacy]
    baseline = calibrate(legacy[:5] + corrected[5:])
    assert baseline["profiles"]["soundRms"]["count"] == 15
    assert baseline["profiles"]["soundRms"]["median"] == .05
    assert baseline["acousticProfile"] == ACOUSTIC_PROFILE
    assert "soundRms" not in calibrate(legacy)["profiles"]
    old_baseline = {**baseline, "acousticProfile": None}
    assert "soundRms" not in analyze(corrected, old_baseline, {})["evidence"]
    assert analyze(corrected, baseline, {})["evidence"]["soundRms"]["available"]
