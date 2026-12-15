# Firebase local and cloud modes

With `FIREBASE_MODE=local`, `start.bat` and `stop.bat` manage the Firebase Auth and Realtime Database emulators and their snapshots. This is the default. With `FIREBASE_MODE=cloud`, the same commands manage MySQL, Spring Boot, FastAPI and React. Firebase Auth and Realtime Database run in Google Firebase. MySQL remains the primary store, including for historical baseline learning and replay.

## Create a Firebase project

1. Open the Firebase Console, choose **Add project**, and create a project on **Spark**. Google Analytics is optional.
2. Under **Build → Authentication**, choose **Get started**. In **Sign-in method**, enable **Email/Password**. Under **Settings → Authorized domains**, add `localhost` for the local browser and your deployed UI hostname if applicable. New projects may require adding `localhost` manually. Use the Authentication **Templates** section to review email verification and password reset.
3. Under **Build → Realtime Database**, create a database in your chosen region and select **Locked mode**. Copy the full database URL, including the regional suffix if present. In **Rules**, replace the default rules with the repository's [database.rules.json](../firebase/database.rules.json) and publish. These rules grant verified users short-lived read access to the device feed for their company after Spring Boot checks MySQL membership. Clients have no write permission and no access to the historical archive. Deploy rules to the same database instance named in the configuration.
4. In **Project settings → General → Your apps**, register a **Web app** and copy the configuration values `apiKey`, `authDomain`, `projectId`, `appId` and `databaseURL`. Firebase Hosting is optional.
5. Configure [Application Default Credentials](https://cloud.google.com/docs/authentication/application-default-credentials) for Spring Boot and the migration utility. For a local Windows installation, use a dedicated service account from **Google Cloud Console → IAM & Admin → Service Accounts** in the same project. Grant Firebase Authentication Admin and Firebase Realtime Database Admin, or equivalent scoped permissions. Enable the Identity Toolkit API if the Admin SDK reports it is disabled. If using a service account key, create a JSON key in the account's **Keys** tab, save it outside the repository with restricted permissions, and point `GOOGLE_APPLICATION_CREDENTIALS` to it. Prefer a keyless ADC mechanism where available. Only the server and migration utility need ADC. The public Web app configuration does not grant Admin access.

[Firebase Console](https://console.firebase.google.com/) · [Firebase pricing and quotas](https://firebase.google.com/pricing)

## Switch an existing installation to cloud mode

1. While still configured for local mode, run `stop.bat` to save the emulator export. Keep the MySQL volume and a separate private backup of the local settings and emulator snapshot.
2. Edit the existing ignored `.env` file. Retain the MySQL and AI settings. Replace the Firebase settings using the Console values and remove both `FIREBASE_AUTH_EMULATOR_HOST` and `FIREBASE_DATABASE_EMULATOR_HOST` from the file and terminal environment. Remove stale `VITE_FIREBASE_PROJECT`, `VITE_FIREBASE_DATABASE_URL`, `VITE_FIREBASE_MODE` and `VITE_FIREBASE_EMULATOR` overrides if you previously set them. The launcher supplies these values to React.

   ```dotenv
   FIREBASE_MODE=cloud
   FIREBASE_PROJECT=your-project-id
   FIREBASE_DATABASE_URL=https://your-database.firebaseio.com
   VITE_FIREBASE_API_KEY=your-web-app-api-key
   VITE_FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
   VITE_FIREBASE_APP_ID=your-web-app-id
   GOOGLE_APPLICATION_CREDENTIALS=C:/private/firebase/machineiot-admin.json
   DEMO_ENABLED=false
   ```

3. Provision existing identities as described below before the affected users sign up for the cloud project. Run `start.bat` and open the normal MachineIOT URL. In cloud mode, Spring Boot checks Auth and Realtime Database during startup. Configuration, credentials or connectivity failures stop startup. Cloud startup skips emulator ports, commands and exports.
4. To return to local mode, run `stop.bat` with the cloud settings, then restore the original local Firebase settings and unset the cloud Web app settings. Use `FIREBASE_MODE=local`, a `demo-*` project and the matching saved snapshot. Accounts created exclusively in cloud mode are tracked separately for emulator snapshot validation. The local and cloud publishers maintain independent delivery state.

With manual process startup, export `FIREBASE_MODE` for Spring Boot and `VITE_FIREBASE_MODE` for Vite. Also export the Web app values with the `VITE_FIREBASE_` prefix, including `VITE_FIREBASE_PROJECT` and `VITE_FIREBASE_DATABASE_URL`. Vite values are public and are resolved when the frontend starts or builds.

## Preserve existing memberships

MySQL uses the Firebase UID as the foreign key for company memberships. The identity command creates the selected accounts in cloud Auth using those exact UIDs and the email addresses recorded in MySQL. It requires a unique email per selected UID and rejects a cloud UID or email collision. Users should have control of their actual inboxes. Skip placeholder demo accounts and review the selected email addresses and existing cloud accounts before provisioning.

In PowerShell, load the private configuration into the shell before running either migration command. From the repository root:

```powershell
. .\scripts\load-env.ps1
.\.venv\Scripts\python.exe -m pip install -r scripts/firebase-migration-requirements.txt
.\.venv\Scripts\python.exe scripts/firebase-migrate.py identities --uid EXISTING_UID
.\.venv\Scripts\python.exe scripts/firebase-migrate.py identities --uid EXISTING_UID --apply
```

Repeat `--uid` for each reviewed account. Obtain UIDs from the local Firebase Auth export or a read-only query of MySQL `users`. Exact existing UID and email pairs are retained. If Firebase already assigned another UID to an email, resolve ownership with your Firebase administrator before continuing. The tool never changes MySQL memberships or replaces an existing cloud account.

The tool creates new accounts with an unshared random password and requires email verification. Each user opens MachineIOT's **Forgot password?**, sets a cloud password through the emailed link, signs in, then verifies their address. No emulator passwords, hashes or tokens transfer.

## Copy historical data

The default command reads MySQL and reports counts and estimated JSON size without writing to Firebase. Review the source company, available Firebase quota and any user-entered metadata or maintenance notes before applying. Keep exports and checkpoint files private.

```powershell
.\.venv\Scripts\python.exe scripts/firebase-migrate.py archive --company COMPANY_ID
.\.venv\Scripts\python.exe scripts/firebase-migrate.py archive --company COMPANY_ID --apply
.\.venv\Scripts\python.exe scripts/firebase-migrate.py archive --company COMPANY_ID --verify-only
```

Omit `--company` to snapshot all companies. The tool connects to the local MySQL endpoint by default using `DB_USER` and `DB_PASSWORD`. To use a different MySQL endpoint or a read-only account, set `MIGRATION_DB_HOST`, `MIGRATION_DB_PORT`, `MIGRATION_DB_NAME` and that account's credentials. The source transaction is read-only.

An apply stages a consistent snapshot in the ignored `.machineiot/cloud-archive.sqlite3` file. Use `--state` with a separate private path for another company or a fresh snapshot. An interrupted run resumes with the same state file, scope and Firebase target. Stable keys overwrite the same records, and each completed batch is read back and checked before the checkpoint is committed. Verification reports the number of matching snapshot records. Extra Firebase records from older snapshots are retained. This command copies a snapshot. Schedule another explicit run with a new state file to copy later changes.

Data is stored under `archive/{companyId}/{table}/{recordId}`, using device and event IDs together for sensor readings. The archive includes source timestamps, physical and synthetic classifications, acoustic qualifications, companies, machines, devices, assignments, approved baselines, predictions, maintenance tasks and records, and alerts. The migration excludes credentials, invitation data, account records, and audit logs. The separate live feed under `companies/{companyId}/devices` publishes current readings and device status.

The default upload budget is 128 MiB of estimated JSON and paths. Adjust it with `--max-mib` after checking the Firebase usage dashboard. Wire overhead, existing stored data, repeat verification and live subscriptions also count toward Firebase quotas. For coursework, begin with one company, keep subscriptions and device counts small, and use MySQL for full history. The design uses Firebase Authentication and Realtime Database. It requires neither Cloud Functions nor a paid hosting service.

## Test against your cloud project

Use a disposable company with two verified Firebase accounts. Give the member access to the company and leave the outsider outside it. Register and pair a dedicated test device through MachineIOT, then assign it to the test machine. Keep physical devices from publishing through the same test credential during the run.

Load your cloud configuration into the test shell. Set `CLOUD_TEST_COMPANY`, `CLOUD_TEST_DEVICE_ID`, `CLOUD_TEST_DEVICE_CREDENTIAL`, and the `CLOUD_TEST_MEMBER_EMAIL`, `CLOUD_TEST_MEMBER_PASSWORD`, `CLOUD_TEST_OUTSIDER_EMAIL` and `CLOUD_TEST_OUTSIDER_PASSWORD` variables privately. Use `API_URL` if Spring Boot is on a non-default port. With the cloud stack running:

```powershell
$env:RUN_FIREBASE_CLOUD_TEST = '1'
.\.venv\Scripts\python.exe -m pytest -q scripts/test_firebase_cloud.py
```

The test sends one temperature fixture through the normal telemetry endpoint and checks Auth membership, cloud publication, denial of cross-company and anonymous reads, denial of client writes, and archive isolation. For archive verification, run `--verify-only` against the applied snapshot. To check client configuration, sign in through React and confirm the Dashboard receives the live feed. Run the existing local integration suite separately with the emulator settings.
