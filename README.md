# MachineIOT

MachineIOT monitors industrial assets using independently measured temperature, vibration, and acoustic signals. Companies manage their own machines, detachable monitoring devices, calibrations, alerts, and maintenance work. The browser uses Firebase Authentication and subscribes to Firebase Realtime Database. Spring Boot authorizes tenant operations and archives telemetry in MySQL. FastAPI calculates experimental condition assessments and estimates time to configured thresholds.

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

## Windows local setup

Install Java 17 JDK, Maven 3.9+, Node.js 22 LTS, Python 3.12, and Docker Desktop with its Linux engine. Run these PowerShell commands from the repository root on first setup. Reuse the same local .env on restart to keep the MySQL credentials in sync with the volume.

```powershell
$dbPassword = [guid]::NewGuid().ToString('N')
$analysisKey = [guid]::NewGuid().ToString('N')
(Get-Content .env.example -Raw).Replace('DB_PASSWORD=', "DB_PASSWORD=$dbPassword").Replace('AI_KEY=', "AI_KEY=$analysisKey") | Set-Content .env
. .\scripts\load-env.ps1
docker compose up -d --wait mysql
npm --prefix frontend ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r .\ai-service\requirements.txt
```

Use four PowerShell windows in the repository root. Leave each process running.

**Terminal 1 · Firebase Authentication and Realtime Database**

```powershell
npx --yes firebase-tools@14.7.0 emulators:start --project demo-machineiot --only auth,database
```

**Terminal 2 · FastAPI**

```powershell
. .\scripts\load-env.ps1
Push-Location ai-service
..\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8100
```

**Terminal 3 · Spring Boot and database migrations**

```powershell
. .\scripts\load-env.ps1
mvn -f backend/pom.xml spring-boot:run
```

**Terminal 4 · Web frontend**

```powershell
npm --prefix frontend run dev
```

Open `http://localhost:5173`. Firebase prints emulator verification and reset links in Terminal 1. For empty MySQL and a persistent demo across emulator restarts, add `--import .firebase --export-on-exit .firebase` to the emulator command after creating your first export with `npx --yes firebase-tools@14.7.0 emulators:export .firebase --project demo-machineiot`. Keep MySQL's volume and the Firebase export together.

### Sandbox fallback

When a network policy blocks the Realtime Database emulator JAR from `storage.googleapis.com`, start Firebase with `--only auth` and set `$env:RTDB_ENABLED = 'false'` in the backend terminal after loading the environment. The UI polls MySQL telemetry through authenticated API requests. This switch requires demo mode and leaves realtime publication and rules untested. Restore the full workflow by enabling the destination and starting both emulators.

### Demo companies

In a fifth terminal, verify the backend is responding, then seed and publish.

```powershell
. .\scripts\load-env.ps1
Invoke-RestMethod http://localhost:8086/api/health
.\.venv\Scripts\python.exe .\scripts\demo.py seed
.\.venv\Scripts\python.exe .\scripts\demo.py publish --calibrate --scenario combined
```

Use `admin@forge.example` for Forge Industries or `admin@harbor.example` for Harbor Works. The generated shared **local demo password** is in `.demo.local.json`, alongside local-only device credentials. The publisher calibrates at the nominal load using 13 samples at five-second intervals. It then deteriorates the first device and leaves the others nominal. The UI labels synthetic readings and experimental predictions.

Use `publish --target "Press Drive A" --scenario vibration --rate 2 --interval 5` to select an independent machine experiment. Valid scenarios and labels are listed in [the generator](scripts/synthetic.py). Stop the publisher to test offline detection. Physical devices are never targeted by this script.

For an emulator platform administrator, first create a verified Firebase identity and register or join a company as that identity. An operator with MySQL access can then set `users.platform_admin=TRUE` for the exact Firebase UID. The web app and API provide no self-escalation route. Company-level content remains behind membership checks.

## Verification

```powershell
mvn -f backend/pom.xml verify
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build
.\frontend\node_modules\.bin\playwright.cmd install chromium
npm --prefix frontend run test:e2e
.\.venv\Scripts\python.exe -m pytest -q ai-service
$env:RUN_INTEGRATION = '1'
$env:RUN_RTDB_TEST = '1'
$env:RUN_OFFLINE_TEST = '1'
.\.venv\Scripts\python.exe -m pytest -q scripts/test_integration.py
.\.venv\Scripts\python.exe ai-service/train.py --output .local-models
```

Leave `RUN_RTDB_TEST` unset for archive-polling verification. The integration tests create disposable tenants in the running demo database. The training script emits a grouped held-out evaluation with precision, recall, F1, a confusion matrix, and time-to-threshold absolute error using synthetic experiments. The fitted classifier is an offline artifact. The reference run is recorded in [synthetic model metadata](ai-service/model-metadata.synthetic.json). The live workflow uses measured features, thresholds, baseline statistics, and Isolation Forest. It never consumes scenario labels.

See [architecture](docs/architecture.md), [API and units](docs/api.md), [hardware commissioning](docs/hardware.md), and [production deployment](docs/deployment.md).
