# MachineIOT

MachineIOT monitors industrial assets using independently measured temperature, vibration, and acoustic signals. Companies manage their own machines, detachable monitoring devices, calibrations, alerts, and maintenance work. The browser uses Firebase Authentication and subscribes to Firebase Realtime Database. Spring Boot authorizes tenant operations and archives telemetry in MySQL. FastAPI calculates experimental condition assessments and estimates experimental windows from combined deterioration patterns.

## Repository layout

| Path | Purpose |
| --- | --- |
| [frontend](frontend) | React 19, TypeScript, Vite 6, Tailwind CSS 4, Recharts |
| [backend](backend) | Java 17, Spring Boot 3.4, Maven, Firebase Admin SDK, Flyway |
| [ai-service](ai-service) | Python 3.11 or 3.12, FastAPI, SciPy, Pandas, scikit-learn |
| [firebase](firebase) | Realtime Database rules and emulator configuration |
| [database](database) | Migration and schema notes |
| [scripts](scripts) | Demo provisioning, synthetic telemetry, integration tests |
| [firmware](firmware) | Arduino integration example and simulator notes |
| [docs](docs) | Architecture, API, hardware, verification, and deployment |

Exact JavaScript dependencies are recorded in the npm lockfile. Python requirements and the Maven POM pin the tested dependency versions. The local database uses MySQL 8.4.

## Run MachineIOT on Windows

Double-click the launcher in the repository root, or run its PowerShell counterpart from any directory.

| Launcher | PowerShell | Effect |
| --- | --- | --- |
| `start.bat` | `start.ps1` | Start MySQL, Firebase Auth and Realtime Database, FastAPI, Spring Boot, and React. Open [MachineIOT](http://localhost:5173) once ready. |
| `start-demo.bat` | `start-demo.ps1` | Start or reuse the same stack, then publish synthetic telemetry using the combined deterioration scenario. |
| `stop.bat` | `stop.ps1` | Stop the managed services in order, save Firebase data, and stop the project MySQL container. Docker Desktop stays open. |

The batch files apply PowerShell's execution-policy override to the launcher process. A launcher reports port conflicts and leaves the application using the port alone. If you have a stack running from the manual commands, export Firebase as described below and shut down those terminals before the first automated launch. Use `stop.bat` before Windows shutdown, logout, or Docker Desktop exit. Service output is in `logs/` and launcher state is in `.machineiot/`.

### One-time setup

Install the Java 17 JDK, Maven 3.9+, Node.js 22 LTS, Python 3.12, and Docker Desktop with the Linux engine and the Docker Compose plugin. Put `mvn`, `node`, `npm`, `py`, and `docker` on PATH. The launcher looks for Java 17 via `JAVA_HOME`, PATH, and common Windows JDK folders. For a custom installation, set `JAVA_HOME` to the Java 17 JDK directory. Start Docker Desktop manually once if it requires first-run setup or uses a custom installation directory.

Run these commands from the repository root when setting up a **new** checkout. Keep the existing `.env`, `.venv`, and installed packages when upgrading a working checkout. If an existing MySQL volume has lost its `.env`, restore the original configuration before starting.

```powershell
if (-not (Test-Path .env)) {
    $dbPassword = [guid]::NewGuid().ToString('N')
    $analysisKey = [guid]::NewGuid().ToString('N')
    (Get-Content .env.example -Raw).Replace('DB_PASSWORD=', "DB_PASSWORD=$dbPassword").Replace('AI_KEY=', "AI_KEY=$analysisKey") | Set-Content -Encoding Ascii .env
}
npm --prefix frontend ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r .\ai-service\requirements.txt
npx --yes firebase-tools@14.7.0 --version
```

Keep the local endpoints from `.env.example`. The launchers use MySQL on 3306, Firebase Auth on 9099, Realtime Database on 9000, FastAPI on 8100, Spring Boot on 8086, and Vite on 5173. Use `NAME=value` entries for the existing credentials. Startup builds the backend with Maven and reuses the local package caches. The first run can download uncached Maven artifacts, the MySQL image, and the Firebase Realtime Database emulator.

### Firebase cloud mode

Local Firebase emulators are the default. To connect to Google Firebase, configure a project, provision existing user identities and choose `FIREBASE_MODE=cloud`. The same Windows launchers continue to manage the other services. [Firebase setup, migration and verification](docs/firebase-cloud.md)

### Preserve existing Firebase and MySQL data

Keep the Compose MySQL volume, the Firebase exports, and `.env` together. For a checkout previously run by hand, place a complete export of its corresponding Auth and Realtime Database emulators in `.firebase/`. If those emulators are still running, export to an empty directory before stopping them. Substitute your existing Firebase project ID if it differs from the template.

```powershell
npx --yes firebase-tools@14.7.0 emulators:export .firebase --project demo-machineiot
```

The launcher checks that the export contains the Firebase accounts referenced by MySQL. Each graceful shutdown writes a new export under `.machineiot/runs/` and records it for the next launch after validation. The previous export remains available and the MySQL volume is retained. For manual email verification or password reset, view the one-time links through your local Auth emulator's `/emulator/v1/projects/demo-machineiot/oobCodes` endpoint. Keep those links and the local exports private.

If shutdown times out, leave the emulators and Docker Desktop running and retry `stop.bat`. If Firebase was forcibly terminated or its export failed, the launcher retains the previous snapshot and blocks an automatic restart. Restore a verified Auth and Realtime Database export from the same MySQL volume before restarting. If you need to recover a stopped run manually, first confirm all its managed processes are stopped and back up the MySQL volume and the local export directories. Keep any earlier `.firebase/` directory separately, place the verified replacement export at `.firebase/`, and move `.machineiot/active.json` and `.machineiot/firebase.json` to a separate backup directory so the launcher can validate and adopt the restored export. Recovery can restore only data present in the matching backup.

### Recover one-click startup safely

Keep the Windows start terminal open while the stack runs. Read service logs in `logs/` if readiness fails. Use `stop.bat` from another window. Shutdown stops publishers, requests a fresh staged Firebase export, then lets Firebase shut down. A validated snapshot becomes the next startup reference. MySQL's volume and previous snapshot files remain available.

If a crash left a stale `.machineiot/active.json`, try `stop.bat` first. If no MachineIOT worker or service port remains active, restore the original Docker context and start the **existing** MySQL container if needed. Run `stop.bat -Recover` only after reviewing the last run’s logs. Recovery checks the container and volume identity and the Firebase account UIDs referenced by MySQL before archiving stale launcher state. It will refuse if those checks fail. A recovered snapshot may predate the failed run.

If a Firebase export is older than MySQL, find the newest complete matching export, including the original Firebase Authentication account UIDs. Keep an offline copy of both data sets and do not recreate accounts or remove the MySQL volume. Have the operator restore the matching export in an isolated copy first, then use that verified pair for the project. MySQL remains the source for archived telemetry and historical records.

### Demo companies

Demo mode requires `DEMO_ENABLED=true` in `.env`. It seeds Forge Industries and Harbor Works only when neither the saved demo state nor existing demo accounts or companies are present. The first seeded run collects nominal calibration samples before starting deterioration of the first device. Later launches reuse the saved device assignments and published calibration records. If the first calibration was interrupted, check its state in the UI before running calibration again.

Use `admin@forge.example` or `admin@harbor.example`. The shared local demo password and device credentials are in `.demo.local.json`. Keep that file with the existing data. If seeding was interrupted or the file is missing for existing demo companies, stop the stack and restore the matching state from backup or have the operator review the partial provisioning. The launcher does not recreate those accounts or rewrite their credentials.

For a custom scenario, stop the automated publisher with `stop.bat`, launch normal mode, and use `scripts/demo.py publish` manually. For example, `publish --target "Press Drive A" --scenario vibration --rate 2 --interval 5` selects an independent experiment. See the [synthetic generator](scripts/synthetic.py) for supported scenarios. The publisher uses synthetic devices.

For an emulator platform administrator, first create a verified Firebase identity and register or join a company as that identity. An operator with MySQL access can then set `users.platform_admin=TRUE` for the exact Firebase UID. Company-level content remains behind membership checks.

## Provision a physical ESP32

Flash the monitoring firmware once, then configure the board through **IoT devices → Manage → Configure ESP32 via USB** in desktop Chrome or Edge. The laptop can remain on its current Wi-Fi or phone hotspot, and the USB cable can stay connected for power while telemetry travels over Wi-Fi. The ESP32's temporary hotspot remains a fallback. See the [USB commissioning guide](docs/hardware.md#configure-through-usb-recommended).

## Three-page workspace

- **Dashboard** shows the selected machine’s current condition, available sensor values, learned normal band, recent warnings, and experimental fault-risk assessment.
- **Machines & Devices** groups machine registration, assignment, USB commissioning and baseline learning.
- **Maintenance & History** groups historical trends, conditions and forecasts, maintenance tasks and records, warnings, and reporting. Company and account settings are in the header.

See the [AI methodology and physical demonstration](docs/ai-methodology.md).

## Independent machine simulator

The Arduino Uno simulator and its standalone Android Bluetooth controller operate independently of the ESP32 monitor. See the [hardware and bench guide](docs/machine-simulator-hardware.md), [Uno firmware](firmware/machine-simulator/README.md), and [Android build and installation instructions](simulator-controller/README.md).

## Verification

The launcher lifecycle can be exercised from Linux through `scripts/local-stack.py`. The Windows-only Docker Desktop launch, hidden console and process-job handling, browser launch, and double-click batch execution require a native Windows desktop test.

```powershell
mvn -f backend/pom.xml verify
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build
.\frontend\node_modules\.bin\playwright.cmd install chromium
npm --prefix frontend run test:e2e
node --test frontend/tests/provisioning.mjs
.\.venv\Scripts\python.exe -m pytest -q ai-service
$env:RUN_INTEGRATION = '1'
$env:RUN_RTDB_TEST = '1'
$env:RUN_OFFLINE_TEST = '1'
.\.venv\Scripts\python.exe -m pytest -q scripts/test_integration.py
.\.venv\Scripts\python.exe ai-service/train.py --output .local-models
```

Leave `RUN_RTDB_TEST` unset for archive-polling verification. The API tests create disposable tenants in the test stack. For fast calibration integration tests, set `BASELINE_MIN_SECONDS=0` in both test services before starting them. Production and normal demo startup use the default 55-second learning duration. See the [experimental model evaluation](docs/ai-methodology.md#synthetic-evaluation).

See [architecture](docs/architecture.md), [API and units](docs/api.md), [hardware commissioning](docs/hardware.md), and [production deployment](docs/deployment.md).
