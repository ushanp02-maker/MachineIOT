# HTTP API

The frontend uses `/api` through the Vite development proxy. Production should serve the SPA and API under one HTTPS origin. Workspace calls require a verified Firebase ID token as `Authorization: Bearer <token>`. Tenant calls also carry `X-Company: <uuid>`. Use the device credential on the telemetry route. Error responses use HTTP status codes and problem details where applicable.

| Method and route below /api | Operation |
| --- | --- |
| GET /health, /me | SQL readiness, verified identity and memberships |
| POST /companies | Register company and initial administrator |
| GET, POST /machines | Search/paginate or create machine |
| GET, PATCH, DELETE /machines/{id} | Read, edit, or archive asset |
| GET /machines/{id}/readings | Archived readings, optional from/to ISO instants and limit |
| GET, POST /devices | List status or issue initial claim |
| PATCH /devices/{id} | Assign or clear machineId, activate, disable, or revoke |
| POST /devices/{id}/claim-code | Rotate one-time pairing code |
| GET /devices/{id}/history | Assignment history |
| POST /iot/claim | Exchange deviceId, hardwareId, and code for device credential |
| POST /iot/telemetry | Validate and archive a sensor event |
| POST /realtime-access | Grant short-lived RTDB read permission to current member |
| GET, POST /machines/{id}/calibrations | List or start healthy collection |
| POST /calibrations/{id}/{calculate,approve,cancel} | Transition calibration |
| POST /machines/{id}/analyze, GET /predictions | Analyze or list persisted predictions |
| GET, POST /tasks, PATCH /tasks/{id}, GET /records | Maintain task and inspection history |
| GET /reports, /overview, /notifications | Aggregates, overview counters, and alerts |
| PATCH /notifications/{id} | Acknowledge or resolve |
| GET /employees, PATCH /employees/{uid} | Manage membership access |
| POST /invitations, /invitations/accept | Create and accept an email-bound one-time invitation |
| PATCH /settings | Update company identity |
| GET /platform/{companies,devices,status,audit} | Platform-only metadata |
| PATCH /platform/companies/{id} | Suspend or reactivate company, with audit |

A claim code expires in 15 minutes and becomes unusable on success. Save the returned credential securely. Disabling or revoking a device invalidates its previous credential.

Physical ESP32 identifiers use `ESP32-` followed by 12 uppercase hexadecimal Wi-Fi station MAC digits in network order. Claim and platform inventory operations also accept colon-separated station MACs and the previous sketch's byte-reversed 12-digit eFuse encoding. Custom identifiers are preserved. The hardware identifier is metadata, separate from the application UUID and issued credential. Source provenance comes from the registered device. Calibration and forecasting use readings from the same source as that assigned device.

```json
{
  "deviceId": "9b3d8058-9cbc-438a-ba62-eb758fce1774",
  "eventId": "57698aa9-a81d-4590-8dfe-ec355dc48d50",
  "sequence": 42,
  "schemaVersion": 1,
  "measuredAt": "2026-12-05T07:15:00Z",
  "temperature": {"temperatureC": 36.1},
  "vibration": {"vibrationRms": 0.35, "peak": 0.71, "frequencyHz": 48.2},
  "status": {"rssi": -54, "firmware": "monitoring-example-0.1"}
}
```

Omit sensor groups and individual features that were unavailable. The server derives availability and synthetic provenance. Vibration acceleration and RMS use m/s² with per-window static gravity removed, gyro uses degrees per second, frequencies and spectral centroid use Hz, and crest factor is dimensionless. Temperature uses Celsius with optional change in Celsius per minute. Sound RMS and peak are relative full-scale linear amplitudes from 0 to 1. Band energy is relative squared amplitude. Battery percentage is optional and valid only with measurement hardware. RSSI uses dBm. New shapes should increment the schema version collaboratively.

`GET /devices/{id}/connections` lists connection-state transitions. `GET /reports/hourly?machine={id}` lists persisted hourly aggregates by data source. Platform operators can register and administratively disable a hardware identifier with `POST /platform/devices`. This keeps hardware inventory separate from company pairing and data access.


Platform administrators can transfer released physical hardware using `POST /api/platform/devices/transfer` with `sourceDeviceId` and `targetDeviceId`. The source company must first disable the physical device, and the destination must be a different active company with a new unpaired physical device record. The operation moves only the hardware registration and invalidates both claim codes and credentials. The destination administrator issues a new claim code after transfer. Historical readings and assignments stay with their original tenant.
