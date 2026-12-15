# Machine baselines and experimental fault windows

## Learning normal behavior

A company administrator assigns a device, starts learning for a named operating mode, and collects measurements while the machine runs normally at that load. The default minimum is 12 distinct timestamps spanning 55 seconds **per eligible parameter**. Set `BASELINE_MIN_SAMPLES` and `BASELINE_MIN_SECONDS` in the local stack environment to change both the progress targets and AI checks. A vibration-only machine can learn a baseline. Temperature and acoustic profiles become available after the relevant sensors collect enough data in a new learning session.

Learning stores sample counts, medians, means, standard deviations, scaled median absolute deviations, percentiles, a normal band, observation timestamps, and a version. Early-to-late median changes and outlier fractions screen calibration windows for drift. An administrator must review and approve the candidate. Use a correctly mounted sensor and a machine known to be operating normally. This procedure cannot establish that a stable machine is healthy independently of operator judgment.

Approved baselines remain fixed until another approved learning session. MySQL scopes them to the tenant, machine, selected mode, and physical or synthetic source. The detachable device identifies the acquisition session, and replacing it preserves the approved baseline. Device replacement or completed maintenance shows **Recalibration required** so that an operator can verify the old measurements still apply. An approved baseline is never silently adapted to live faults.

## Historical analysis without an ESP32 connection

1. In **Baseline learning**, select a machine and open **Learn from historical physical measurements**. Enter a period when the machine was known to be operating normally in the selected mode. Each search covers at most seven days and 2,000 readings.
2. Review the selected time window and sensor profiles. The search uses archived physical readings from one device per candidate, filters isolated temperature and vibration outliers, and checks remaining samples for stability. MySQL retains the original readings. The standard baseline requires 12 readings per included parameter and the configured minimum duration. Enable the six-sample demonstration fallback explicitly if the archive is too small for a standard baseline.
3. Approve the candidate from the same page. The review shows the profile coverage and the demonstration label where applicable. Acoustic data qualifies only when it carries the corrected INMP441 firmware profile and is stable. A temperature or vibration baseline can be approved with partial sensor coverage.
4. Open **Dashboard → Historical replay**, select the approved baseline, and choose a replay range that starts after the displayed search cutoff. Only later physical measurements from the same machine and device enter the model. Step through the archive or jump to a reading. Each assessment uses the readings up to that point. A replay range shows up to 360 readings in chronological order.
5. Review health, severity, affected parameters, and the experimental risk assessment. Any forecast window is relative to the archived reading time. A withheld forecast includes the reason. Historical approvals and replay results are separate from live baselines, predictions, and alerts.

## Condition and forecast

The assessment calculates signed deviations from the machine’s median, persistent limit breaches, and joint outliers when enough complete rows support Isolation Forest. The score starts at 100 and subtracts per-sensor deviation penalties and a joint outlier penalty. Missing sensors are reported as unavailable and carry no zero value or anomaly penalty. A one-sensor assessment is possible. Its coverage is narrower than an assessment of several sensors.

The experimental fault model requires at least two corroborating parameter trends. It uses a robust Theil–Sen slope with a positive lower slope bound, deviation persistence, recurring excursions, and joint load. Twenty scenarios vary future trend continuation and cumulative damage budgets. The model issues a window only when at least 16 scenarios reach a simulated damage event within 60 minutes. The displayed window is the 10th–90th percentile of simulated event times. The fraction of scenarios producing a window is scenario coverage. It is not a calibrated probability of machine failure.

The system preserves immediate threshold warnings and treats them separately from fault windows. It withholds a fault window when the evidence is too short, flat, missing, or inconclusive. Historical records from previous model versions remain in MySQL. Their old threshold projections are no longer rendered as fault forecasts.

## Synthetic evaluation

Run `python ai-service/train.py --output .local-models` from the repository root with the AI dependencies installed. The historical script name is retained for compatibility. It now evaluates a fixed, versioned model without training a fitted estimator. It generates independent experiments with heterogeneous slopes, sensor noise, and nonlinear latent damage. Inference sees only the observation prefix. Future latent events provide evaluation labels. Physical telemetry never carries a simulator scenario label.

The checked-in reference run used 120 synthetic experiments and reported 40 true negatives, 0 false positives, 36 missed events and 44 detected events. Precision was 1.00, recall 0.55, and F1 0.710 on this synthetic distribution. The 44 matched windows had a midpoint mean absolute error of 3.10 minutes and captured 41 of the 44 synthetic events. The interval metric is conditional on an issued, matched window. These simulated events and model scores provide no industrial failure-rate or remaining-useful-life validation. [Reference results](../ai-service/model-metadata.synthetic.json)

## Demonstration

1. In **Machines & Devices**, select the physical machine, confirm the MPU reports valid vibration, and start **Baseline learning** for normal load.
2. Run the simulator in a steady normal condition and approve the candidate after the sample and duration targets are met.
3. In **Dashboard**, select the same machine and **Vibration**. Show the blue measured series, green normal band, and learned median. Increase the simulator motor setting gradually to demonstrate measured deviations. The ESP32 observes the physical motion independently of the simulator controller.
4. To demonstrate the fault-risk gate, use healthy baselines for at least two connected sensors and observe sustained, physically safe, corroborating deterioration for several minutes. If the model abstains, show the **No reliable fault window available** result and explain the evidence. Do not override hardware thermal limits to force a forecast.
5. In **Maintenance & History**, review the earlier readings, fault events, forecasts, and completed work. Export the selected machine history as JSON.
