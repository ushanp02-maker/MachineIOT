"""Train/evaluate an optional experimental model with experiment-grouped holdout."""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys

import joblib
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, confusion_matrix, mean_absolute_error
from sklearn.model_selection import GroupShuffleSplit

from analysis import forecast, series

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from synthetic import generator, reading  # noqa: E402

LABELS = ["healthy", "overheating", "vibration", "sound", "combined"]
START = datetime(2025, 1, 1, tzinfo=timezone.utc)
FEATURES = ["temperatureDelta", "vibrationDelta", "acousticDelta", "temperatureSlope", "vibrationSlope", "acousticSlope"]


def features(window, baseline):
    temperature = series(window, "temperatureC")
    vibration = series(window, "vibrationRms")
    sound = series(window, "soundRms")
    data = (temperature, vibration, sound)
    if any(len(values) < 12 for values in data):
        return None
    return [float(values[-1][1] - base) for values, base in zip(data, baseline)] + [
        float(np.polyfit([(time - values[0][0]) / 60 for time, _ in values], [item for _, item in values], 1)[0])
        for values in data
    ]


def experiments(count, seed):
    for run in range(count):
        rng = generator(seed + run)
        scenario = LABELS[run % len(LABELS)]
        baseline = (rng.uniform(31, 52), rng.uniform(.2, .51), rng.uniform(.045, .16))
        rate = rng.uniform(.65, 1.45)
        records = [reading("synthetic-experiment", step, scenario, rng, baseline=baseline, rate=rate,
                           measured=START + timedelta(seconds=step * 5)) for step in range(200)]
        yield scenario, baseline, records


def evaluate_forecast(runs):
    targets = []
    estimates = []
    for scenario, baseline, records in runs:
        if scenario not in ("combined", "overheating"):
            continue
        values = series(records, "temperatureC")
        upper = baseline[0] + 3
        crossing = next((time for time, value in values if value >= upper), None)
        if crossing is None:
            continue
        for stop in (24, 36, 48):
            prefix = values[:stop]
            truth_minutes = (crossing - prefix[-1][0]) / 60
            if truth_minutes <= 0:
                continue
            prediction = forecast(prefix, upper, prefix[-1][1])
            targets.append(truth_minutes)
            estimates.append(prediction.get("minutes"))
    pairs = [(truth, estimate) for truth, estimate in zip(targets, estimates) if estimate is not None]
    return {"eligibleWindows": len(targets), "forecastWindows": len(pairs),
            "maeMinutes": float(mean_absolute_error(*zip(*pairs))) if pairs else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--experiments", type=int, default=100)
    parser.add_argument("--seed", type=int, default=2107)
    args = parser.parse_args()
    if args.experiments < 50:
        parser.error("Use at least 50 independent experiments")
    runs = list(experiments(args.experiments, args.seed))
    x, y, group = [], [], []
    for run, (scenario, baseline, records) in enumerate(runs):
        for stop in (24, 42, 63, 84):
            x.append(features(records[max(0, stop - 36):stop], baseline))
            y.append(scenario)
            group.append(run)
    x, y, group = np.array(x), np.array(y), np.array(group)
    train, test = next(GroupShuffleSplit(test_size=.25, random_state=args.seed).split(x, y, group))
    model = RandomForestClassifier(n_estimators=150, min_samples_leaf=3, random_state=args.seed)
    model.fit(x[train], y[train])
    predicted = model.predict(x[test])
    metadata = {
        "modelVersion": "synthetic-rf-1.0", "dataSource": "synthetic-only", "experimental": True,
        "seed": args.seed, "features": FEATURES, "labels": LABELS,
        "trainExperiments": len(set(group[train])), "testExperiments": len(set(group[test])),
        "classification": classification_report(y[test], predicted, labels=LABELS, output_dict=True, zero_division=0),
        "confusionMatrix": confusion_matrix(y[test], predicted, labels=LABELS).tolist(),
        "forecastEvaluation": evaluate_forecast([runs[i] for i in sorted(set(group[test]))]),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, args.output / "synthetic-rf.joblib")
    (args.output / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    main()
