"""Evaluate the fixed experimental model against separate synthetic experiments."""
import argparse
import json
from pathlib import Path

import numpy as np
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

from degradation import HORIZON_MINUTES, MODEL_VERSION, characterize, estimate


def experiment(seed):
    rng = np.random.default_rng(seed)
    time = np.arange(-10, HORIZON_MINUTES + 1, dtype=float)
    slopes = rng.uniform(.04, .48, 3) if seed % 3 else rng.uniform(-.06, .07, 3)
    offsets = rng.uniform(1.0, 4.5, 3) if seed % 3 else rng.uniform(-.3, .8, 3)
    latent = offsets + np.outer(time, slopes)
    observed = latent + rng.normal(0, .22, latent.shape)
    # Independent ground-truth generator with heterogeneous tolerance and nonlinear damage.
    future = np.maximum(0, latent[11:] - 1.2)
    load = .045 * np.mean(future ** 1.75, axis=1) + .029 * np.prod(np.sort(future, axis=1)[:, -2:], axis=1)
    failures = np.flatnonzero(np.cumsum(load) >= rng.uniform(16, 46))
    truth = int(failures[0] + 1) if len(failures) else None
    history = observed[:11]
    # Intermediate samples are independently measured in the synthetic observation phase.
    seconds = np.arange(-600, 1, 15, dtype=float)
    profile = {"mean": 0, "median": 0, "scale": 1}
    evidence = {}
    for i in range(3):
        values = np.interp(seconds / 60, time[:11], history[:, i]) + rng.normal(0, .08, len(seconds))
        evidence[str(i)] = {**characterize(list(zip(seconds, values)), profile), "available": True, "trendReady": True}
    return truth, estimate(evidence)["window"]


def evaluate(seeds):
    rows = [experiment(seed) for seed in seeds]
    truth = [fault is not None for fault, _ in rows]
    forecast = [window is not None for _, window in rows]
    precision, recall, f1, _ = precision_recall_fscore_support(truth, forecast, average="binary", zero_division=0)
    tn, fp, fn, tp = confusion_matrix(truth, forecast, labels=[False, True]).ravel()
    matched = [(fault, window) for fault, window in rows if fault is not None and window is not None]
    errors = [abs(fault - (window["fromMinutes"] + window["toMinutes"]) / 2) for fault, window in matched]
    return {
        "modelVersion": MODEL_VERSION, "dataSource": "synthetic degradation proxy", "training": "fixed model; no fitting",
        "experiments": len(rows), "horizonMinutes": HORIZON_MINUTES,
        "confusionMatrix": [[int(tn), int(fp)], [int(fn), int(tp)]],
        "precision": precision, "recall": recall, "f1": f1,
        "falseAlarmRate": float(fp / (tn + fp)) if tn + fp else None,
        "matchedWindows": len(matched), "midpointMAEMinutes": float(np.mean(errors)) if errors else None,
        "matchedWindowCoverage": sum(window["fromMinutes"] <= fault <= window["toMinutes"] for fault, window in matched) / len(matched) if matched else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    result = evaluate(range(1000, 1120))
    (args.output / "model-metadata.synthetic.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
