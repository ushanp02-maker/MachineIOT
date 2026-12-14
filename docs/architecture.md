# System architecture

```mermaid
flowchart LR
    Device[ESP32 or synthetic publisher] -->|Device bearer credential over HTTPS| API[Spring Boot]
    Browser[React workspace] -->|Firebase ID token and selected company| API
    Browser --> Auth[Firebase Authentication]
    API -->|Verify identity and email| Auth
    API -->|Authoritative tenant rows and telemetry| DB[(MySQL)]
    API -->|Bounded measurement windows| AI[FastAPI]
    API -->|Retryable latest reading publication| RTDB[(Firebase Realtime Database)]
    RTDB -->|Authorized snapshot listener| Browser
```

Spring validates Firebase credentials and the verified email claim. It resolves membership and role for every protected tenant request. MySQL uses scoped queries and composite ownership constraints for assignments, readings, calibration, predictions, and maintenance. A device bearer secret establishes the company and device from its credential row. The client never supplies a trusted company, machine, simulator label, or actuator value for telemetry.

An assignment is an interval. The server derives the historical machine from the measurement timestamp and retains old rows after reassignment. Measurement timestamps must be within one day in the past or 30 seconds in the future. Duplicate device and event IDs return the original success semantics. Secured, transactional storage precedes asynchronous RTDB publication. When RTDB is enabled, the browser subscribes after obtaining a short-lived tenant read lease; server credentials own all writes and unauthenticated reads are denied. Revocation removes the relevant lease path before persisting company or account suspension.

A baseline records healthy observations for an assigned device and operating mode. Review checks medians, percentiles, scale, and frequency statistics before activation. Reassignment requires a new baseline. Live analysis uses the latest approved baseline for the active assignment. Automatic operating-mode inference is future work.

Health starts at 100 and subtracts per-sensor penalties for deviations over one standard deviation, persistent threshold breaches, and supported threshold forecasts. Each sensor contributes at most 45 points and a multivariate anomaly adds 10. Missing calibrated signals suppress the score. Temperature and vibration are required for calibration. Acoustic measurements are optional. Forecasts require 12 samples and at least 45 seconds of coverage, use rolling medians and linear regression, and require a positive slope, p-value at most 0.01, and R² of at least 0.65. Forecast intervals reflect slope uncertainty under regression assumptions and do not estimate equipment life.

The reference deployment uses one backend worker. Device rate limits and alert deduplication are process-local. Horizontal deployment requires shared rate limiting and coordinated background workers. MySQL keeps raw telemetry for 90 days by default. The reports endpoint calculates seven-day aggregates. Offline condition uses a 30-second stale threshold by default.

Hourly aggregates retain source provenance and include sample counts and per-sensor means. Configure raw retention with `RETENTION_DAYS`, aggregate retention with `AGGREGATE_RETENTION_DAYS`, and refresh frequency with `AGGREGATE_INTERVAL_MS`. A positive `MACHINE_LIMIT` caps active machines per company.


## Current assessment and operations

The company workspace has three top-level pages. Dashboard combines live Realtime Database readings with archived MySQL samples, including a polling fallback. Long ranges use at most one actual reading per time bucket. Machines & Devices groups registration, USB setup and calibration. Maintenance & History shows tenant-scoped readings, fault events, records and forecasts.

Baselines remain tied to machine, tenant, operating mode and source. Approved profiles are immutable during monitoring. Immediate threshold alerts and experimental joint deterioration forecasts use separate outputs. See [AI methodology](ai-methodology.md).

The Windows launcher keeps a visible owner terminal, checks readiness, and stages Firebase export independently of the final emulator exit. It promotes validated snapshots with an atomic pointer and preserves recovery material when export or process checks fail. See the [recovery workflow](../README.md#recover-one-click-startup-safely).
