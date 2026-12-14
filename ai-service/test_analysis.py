from datetime import datetime, timedelta, timezone

from analysis import analyze, calibrate, forecast


def samples(count, slope=0):
    start = datetime(2025, 1, 1, tzinfo=timezone.utc)
    return [
        {"measuredAt": (start + timedelta(seconds=i * 5)).isoformat(),
         "temperature": {"temperatureC": 34 + i * slope},
         "vibration": {"vibrationRms": .3}, "synthetic": True}
        for i in range(count)
    ]


def test_uncalibrated_and_missing_sensor():
    assert analyze(samples(20), None, {})["condition"] == "Uncalibrated"
    baseline = calibrate(samples(20))
    batch = samples(20)
    del batch[-1]["temperature"]
    result = analyze(batch, baseline, {})
    assert result["condition"] == "Insufficient data"
    assert result["healthScore"] is None


def test_healthy_and_forecast():
    baseline = calibrate(samples(20))
    assert analyze(samples(20), baseline, {})["condition"] == "Healthy"
    result = analyze(samples(20, .03), baseline, {"temperatureC": 40})
    assert 14 < result["evidence"]["temperatureC"]["forecast"]["minutes"] < 17
    assert result["dataSource"] == "synthetic"


def test_persistent_excess_is_critical():
    result = analyze(samples(20, 1), calibrate(samples(24)), {})
    assert result["condition"] == "Critical"
    assert "Suspected overheating" in result["suspected"]


def test_short_history_does_not_forecast():
    assert forecast([(0, 1.), (5, 2.)], 3., 2.)["status"] == "Insufficient historical data"


def test_vibration_only_suppresses_even_vibration_forecast():
    baseline = calibrate(samples(20))
    reading_batch = samples(20)
    for reading in reading_batch:
        del reading["temperature"]
        reading["vibration"]["vibrationRms"] = 2
    result = analyze(reading_batch, baseline, {})
    assert result["condition"] == "Insufficient data"
    assert result["healthScore"] is None
    assert result["evidence"]["vibrationRms"] == {"available": True}
    assert not result["suspected"]


def test_source_mismatch_and_mixed_calibration():
    import pytest

    synthetic = samples(20)
    physical = [{**reading, "synthetic": False} for reading in synthetic]
    with pytest.raises(ValueError, match="single data source"):
        calibrate([*synthetic, *physical])
    assert analyze(physical, calibrate(synthetic), {})["condition"] == "Uncalibrated"
    mixed = analyze([*synthetic, *physical], calibrate(physical), {})
    assert mixed["condition"] == "Insufficient data"
    assert mixed["dataSource"] == "mixed"
    assert analyze(physical, calibrate(physical), {})["condition"] == "Healthy"
