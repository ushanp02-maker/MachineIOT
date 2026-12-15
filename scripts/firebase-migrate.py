"""Copy a read-only MachineIOT snapshot or provision Firebase Auth UIDs explicitly."""
import argparse
from contextlib import closing
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys

# Fixed SQL projections. Credential tables, audit logs, invitations and account records
# never enter the data export.
TABLES = {
    "companies": "id,name,active,created_at",
    "machines": "id,company_id,name,type,details,archived,created_at,updated_at",
    "devices": "id,company_id,hardware_id,name,active,synthetic,last_seen,status,created_at",
    "device_assignments": "id,company_id,device_id,machine_id,started_at,ended_at",
    "sensor_readings": "device_id,event_id,company_id,machine_id,sequence_number,measured_at,ingested_at,synthetic,payload",
    "machine_baselines": "id,company_id,machine_id,mode,statistics,created_at",
    "predictions": "id,company_id,machine_id,result,created_at",
    "maintenance_tasks": "id,company_id,machine_id,title,assignee,priority,due_date,status,created_at,updated_at",
    "maintenance_records": "id,company_id,task_id,author,kind,notes,created_at",
    "notifications": "id,company_id,resource_id,kind,severity,evidence,acknowledged,resolved,created_at",
}
JSON_FIELDS = {"details", "status", "payload", "statistics", "result", "evidence"}
BOOLEAN_FIELDS = {"active", "archived", "synthetic", "acknowledged", "resolved"}
STATUS_FIELDS = {"acousticProfile", "battery", "rssi", "firmware"}
TELEMETRY_FIELDS = {
    "eventId", "deviceId", "machineId", "schemaVersion", "sequence", "measuredAt", "synthetic",
    "temperature", "vibration", "sound", "availability", "status",
}
ROOT = Path(__file__).resolve().parent.parent


def timestamp(value):
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return value.isoformat() if isinstance(value, date) else value


def firebase_value(value):
    """Canonicalize nulls and empty collections, which RTDB stores as absent."""
    if isinstance(value, dict):
        return {key: child for key, item in value.items()
                if (child := firebase_value(item)) is not None and child != {} and child != []}
    if isinstance(value, list):
        entries = [None if child == {} or child == [] else child for child in map(firebase_value, value)]
        while entries and entries[-1] is None:
            entries.pop()
        return entries
    return value


def archive_record(table, row):
    record = {}
    for key in TABLES[table].split(","):
        value = row[key]
        if value is None:
            continue
        if key in BOOLEAN_FIELDS:
            value = bool(value)
        if key in JSON_FIELDS and not (table == "maintenance_tasks" and key == "status"):
            value = json.loads(value)
        if key == "payload":
            value = {field: value[field] for field in TELEMETRY_FIELDS if field in value}
            if isinstance(value.get("status"), dict):
                value["status"] = {field: item for field, item in value["status"].items() if field in STATUS_FIELDS}
        if table == "devices" and key == "status":
            value = {field: item for field, item in value.items() if field in STATUS_FIELDS}
        record[key] = timestamp(value)
    company = row["id"] if table == "companies" else row["company_id"]
    record_id = f"{row['device_id']}:{row['event_id']}" if table == "sensor_readings" else row["id"]
    if not all(re.fullmatch(r"[A-Fa-f0-9:-]{36,73}", value) for value in (company, record_id)):
        raise ValueError("Unexpected archive ID format")
    path = f"archive/{company}/{table}/{record_id}"
    return path, json.dumps(firebase_value(record), ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def source_connection():
    import mysql.connector

    return mysql.connector.connect(host=os.getenv("MIGRATION_DB_HOST", "127.0.0.1"),
                                   port=int(os.getenv("MIGRATION_DB_PORT", "3306")),
                                   database=os.getenv("MIGRATION_DB_NAME", "machineiot"),
                                   user=os.getenv("DB_USER", "machineiot"), password=os.environ["DB_PASSWORD"],
                                   time_zone="+00:00", connection_timeout=10)


def records(company):
    with closing(source_connection()) as source:
        source.start_transaction(consistent_snapshot=True, isolation_level="REPEATABLE READ", readonly=True)
        for table, columns in TABLES.items():
            scope = "id" if table == "companies" else "company_id"
            clause = f" WHERE {scope}=%s" if company else ""
            with closing(source.cursor(dictionary=True)) as cursor:
                cursor.execute(f"SELECT {columns} FROM {table}{clause}", (company,) if company else ())
                for row in cursor:
                    yield archive_record(table, row)


def cloud_app():
    import firebase_admin

    project = os.environ.get("FIREBASE_PROJECT", "")
    url = os.environ.get("FIREBASE_DATABASE_URL", "")
    if (os.environ.get("FIREBASE_MODE") != "cloud" or project.startswith("demo-")
            or not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project)
            or not re.fullmatch(r"https://[a-z0-9-]+(?:[.][a-z0-9-]+)?[.](?:firebaseio[.]com|firebasedatabase[.]app)/?", url)
            or any(key in os.environ for key in ("FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_DATABASE_EMULATOR_HOST"))):
        raise ValueError("Set explicit cloud Firebase configuration and unset both emulator hosts")
    return firebase_admin.initialize_app(options={"projectId": project, "databaseURL": url.rstrip("/"), "httpTimeout": 25})


def estimate(items):
    counts = {table: 0 for table in TABLES}
    size = 0
    for path, payload in items:
        counts[path.split("/")[2]] += 1
        size += len(path.encode("utf-8")) + len(payload.encode("utf-8")) + 4
    for table, count in counts.items():
        print(f"{table}: {count}")
    print(f"Total: {sum(counts.values())} records, estimated {size / 1024**2:.2f} MiB of JSON and paths")
    return sum(counts.values()), size


def open_state(path):
    path = path.resolve()
    if path.is_relative_to(ROOT) and not path.is_relative_to(ROOT / ".machineiot"):
        raise ValueError("Keep migration state under .machineiot or outside the repository")
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if not path.exists():
        path.touch(mode=0o600, exist_ok=False)
    return sqlite3.connect(path, timeout=1)


def prepare(state, target, company):
    state.executescript("""
        CREATE TABLE IF NOT EXISTS target (binding TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS records (
            path TEXT PRIMARY KEY, payload TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0
        );
    """)
    binding = json.dumps([1, target, company])
    with state:
        state.execute("BEGIN IMMEDIATE")
        existing = state.execute("SELECT binding FROM target").fetchone()
        if existing:
            if existing != (binding,):
                raise ValueError("Snapshot belongs to another Firebase target or company scope")
            return
        print("Staging a consistent MySQL snapshot locally", flush=True)
        state.executemany("INSERT INTO records(path,payload) VALUES (?,?)", records(company))
        state.execute("INSERT INTO target VALUES (?)", (binding,))


def synchronize(state_path, app, company, max_mib, verify_only):
    from firebase_admin import db

    if verify_only and not state_path.is_file():
        raise ValueError("Verification requires an existing snapshot")
    with closing(open_state(state_path)) as state:
        if verify_only and (not state.execute("SELECT 1 FROM sqlite_master WHERE name='target'").fetchone()
                            or not state.execute("SELECT 1 FROM target").fetchone()):
            raise ValueError("Verification requires a completed local snapshot")
        prepare(state, [app.project_id, app.options.get("databaseURL")], company)
        total, size = estimate(state.execute("SELECT path,payload FROM records"))
        if not verify_only and size > max_mib * 1024**2:
            raise ValueError("Snapshot exceeds --max-mib. Use a narrower company scope or review your Firebase quota")
        root = db.reference("/", app=app)
        # Retrying a batch overwrites the same keys with the same staged values.
        with state:
            state.execute("BEGIN IMMEDIATE")
            complete = 0 if verify_only else state.execute("SELECT COUNT(*) FROM records WHERE verified=1").fetchone()[0]
            last = ""
            while True:
                batch = state.execute("""
                    SELECT path,payload FROM records WHERE path>? AND (? OR verified=0)
                    ORDER BY path LIMIT 50
                    """, (last, verify_only)).fetchall()
                if not batch:
                    break
                if not verify_only:
                    updates, encoded_size = {}, 0
                    for path, payload in batch:
                        entry_size = len(path.encode("utf-8")) + len(payload.encode("utf-8")) + 4
                        if entry_size > 1024**2:
                            raise ValueError("An archive record exceeds the 1 MiB write budget")
                        if encoded_size + entry_size > 1024**2:
                            root.update(updates)
                            updates, encoded_size = {}, 0
                        updates[path] = json.loads(payload)
                        encoded_size += entry_size
                    root.update(updates)
                for path, payload in batch:
                    if firebase_value(root.child(path).get()) != json.loads(payload):
                        raise ValueError(f"Archive verification failed for {path}")
                last = batch[-1][0]
                state.executemany("UPDATE records SET verified=1 WHERE path=?", [(path,) for path, _ in batch])
                complete += len(batch)
                state.commit()
                print(f"Verified {complete}/{total}", flush=True)
                state.execute("BEGIN IMMEDIATE")
            print(f"Verified records: {complete}/{total}")


def provision_identities(uids, apply):
    from firebase_admin import auth

    app = cloud_app() if apply else None
    with closing(source_connection()) as source, closing(source.cursor(dictionary=True, buffered=True)) as cursor:
        users = []
        for uid in sorted(set(uids)):
            cursor.execute("SELECT uid,email FROM users WHERE uid=%s AND active", (uid,))
            row = cursor.fetchone()
            if row is None:
                raise ValueError("Every selected UID must belong to an active MySQL user")
            cursor.execute("SELECT COUNT(*) count FROM users WHERE LOWER(email)=LOWER(%s)", (row["email"],))
            if cursor.fetchone()["count"] != 1:
                raise ValueError("An address is shared by several MySQL users. Resolve the duplicate before provisioning")
            users.append(row)
    if not apply:
        print(f"Would provision {len(users)} explicitly selected active identities with their existing UIDs")
        return
    pending = []
    for row in users:
        try:
            cloud_user = auth.get_user(row["uid"], app=app)
        except auth.UserNotFoundError:
            cloud_user = None
        try:
            email_owner = auth.get_user_by_email(row["email"], app=app)
        except auth.UserNotFoundError:
            email_owner = None
        if (cloud_user and (cloud_user.email or "").casefold() != row["email"].casefold()) or (
                email_owner and email_owner.uid != row["uid"]):
            raise ValueError("Cloud UID or email collision. Resolve account ownership before importing")
        if cloud_user is None:
            pending.append(row)
    for row in pending:
        auth.create_user(uid=row["uid"], email=row["email"], email_verified=False,
                         password=secrets.token_urlsafe(48), app=app)
    print(f"Provisioned {len(pending)} of {len(users)} selected accounts. Existing exact matches were retained.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operations = parser.add_subparsers(dest="operation", required=True)
    archive = operations.add_parser("archive")
    mode = archive.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--verify-only", action="store_true")
    archive.add_argument("--company", help="limit export to one MySQL company ID")
    archive.add_argument("--state", type=Path, default=ROOT / ".machineiot" / "cloud-archive.sqlite3")
    archive.add_argument("--max-mib", type=int, default=128)
    identities = operations.add_parser("identities")
    identities.add_argument("--uid", required=True, action="append", help="existing MySQL UID; may be repeated")
    identities.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.operation == "identities":
        provision_identities(args.uid, args.apply)
    elif args.apply or args.verify_only:
        if args.max_mib <= 0:
            parser.error("--max-mib must be positive")
        synchronize(args.state, cloud_app(), args.company, args.max_mib, args.verify_only)
    else:
        estimate(records(args.company))


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
    except Exception as error:
        # SDK errors can contain database connection details or account addresses.
        sys.exit(f"Migration stopped ({type(error).__name__}). Check configuration and retry with the same snapshot.")
