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


def archived(count, slope=0):
    return [{**row, "synthetic": False, "deviceId": "physical-device", "sound": {"soundRms": 2e-10}}
            for row in samples(count, slope)]


def test_historical_selection_filters_outliers_and_legacy_audio_without_rewriting_samples():
    from copy import deepcopy
    from historical import historical_baseline

    rows = archived(16)
    rows[7]["temperature"]["temperatureC"] = 95
    before = deepcopy(rows)
    baseline = historical_baseline(rows[::-1], allow_demo=True)
    assert rows == before
    assert baseline["historical"]["excludedOutliers"] == 1
    assert not baseline["historical"]["demonstration"]
    assert baseline["profiles"]["temperatureC"]["median"] == 34
    assert set(baseline["profiles"]) == {"temperatureC", "vibrationRms"}


def test_historical_demo_requires_opt_in_and_never_combines_devices_or_duplicate_times():
    from historical import historical_baseline

    rows = archived(6)
    with pytest.raises(ValueError, match="No stable"):
        historical_baseline(rows)
    assert historical_baseline(rows, allow_demo=True)["historical"]["demonstration"]
    with pytest.raises(ValueError, match="No stable"):
        historical_baseline(rows[:3] + [{**row, "deviceId": "other"} for row in rows[3:]], allow_demo=True)
    with pytest.raises(ValueError, match="No stable"):
        historical_baseline(rows[:5] * 3, allow_demo=True)
    with pytest.raises(ValueError, match="physical"):
        historical_baseline(samples(16), allow_demo=True)


def test_historical_rejects_drift_and_omits_unreliable_corrected_acoustics():
    from analysis import ACOUSTIC_PROFILE
    from historical import historical_baseline

    drifting = archived(14, slope=1)
    for row in drifting:
        del row["vibration"]
    with pytest.raises(ValueError, match="No stable"):
        historical_baseline(drifting)
    stable = archived(14)
    for index, row in enumerate(stable):
        row.update(status={"acousticProfile": ACOUSTIC_PROFILE}, sound={"soundRms": .05 + index * .03})
    baseline = historical_baseline(stable)
    assert "soundRms" not in baseline["profiles"]


def test_archived_prediction_uses_latest_prefix_and_reports_reason_without_trend():
    from historical import historical_baseline

    baseline = historical_baseline(archived(12), allow_demo=True)
    later = archived(2)
    later[1]["temperature"]["temperatureC"] = 42
    early = analyze(later[:1], baseline, {})
    late = analyze(later, baseline, {})
    assert early["condition"] == "Normal"
    assert late["healthScore"] < early["healthScore"]
    assert late["evidence"]["temperatureC"]["thresholdExceeded"]
    assert late["faultRisk"]["window"] is None and late["faultRisk"]["reason"]


def test_historical_standard_baseline_can_span_dense_archive():
    from historical import historical_baseline

    start = datetime(2025, 1, 1, tzinfo=timezone.utc)
    rows = archived(130)
    for index, row in enumerate(rows):
        row["measuredAt"] = (start + timedelta(milliseconds=500 * index)).isoformat()
    baseline = historical_baseline(rows, allow_demo=True)
    assert not baseline["historical"]["demonstration"]
    assert baseline["profiles"]["temperatureC"]["count"] >= 111
