"""Run the existing local MachineIOT services and preserve their paired data."""
import ctypes
from ctypes import wintypes
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess as sp
import sys
import time
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4
import webbrowser


ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / ".machineiot"
LOGS = ROOT / "logs"
ACTIVE = STATE / "active.json"
SNAPSHOT = STATE / "firebase.json"
WINDOWS = os.name == "nt"
PYTHON = ROOT / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")
DEMO_STATE = ROOT / ".demo.local.json"
LOCAL = "http://127.0.0.1"
WEB = "http://localhost:5173"
HEALTH = LOCAL + ":8086/api/health"
SERVICES = ("demo", "frontend", "backend", "ai", "firebase")
HTTP = build_opener(ProxyHandler({}))
FIREBASE_VERSION = "14.7.0"

# Emit SIGINT inside the CLI. A Windows console broadcast would also interrupt
# Firebase's Java database child before the CLI could export its contents.
FIREBASE_BOOTSTRAP = """
const fs = require('node:fs');
const path = require('node:path');
const stop = process.argv.splice(1, 1)[0];
const cli = process.argv[1];
// Auth writes verification and reset links to the CLI's unfiltered file logger.
// Keep console output, which the supervisor redacts before saving.
require(path.resolve(path.dirname(cli), '..', 'logger.js')).useFileLogger =
    () => path.join(process.cwd(), 'firebase-debug.log');
require(cli);
const timer = setInterval(() => {
    if (fs.existsSync(stop) && process.listenerCount('SIGINT')) {
        clearInterval(timer);
        process.emit('SIGINT');
    }
}, 250);
timer.unref();
"""


class StackError(Exception):
    pass


def say(message):
    print(message, flush=True)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data), encoding="utf-8")
    temporary.replace(path)


@contextmanager
def lock(path):
    with path.open("a+b") as handle:
        if WINDOWS:
            import msvcrt
            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise StackError("Another MachineIOT operation is in progress.") from error
        else:
            import fcntl
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise StackError("Another MachineIOT operation is in progress.") from error
        yield


def http(path, *, expect_json=True, headers=None):
    with HTTP.open(Request(path, headers=headers or {}), timeout=2) as response:
        return json.load(response) if expect_json else response.read()


def wait_for(description, check, seconds, worker=None):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if worker is not None and worker.poll() is not None:
            raise StackError(f"{description} exited. See its log in the logs directory.")
        try:
            if check():
                return
        except (ValueError, OSError, URLError):
            pass
        time.sleep(0.5)
    raise StackError(f"Timed out waiting for {description}. Check its log and try stop again if needed.")


def available_port(port):
    addresses = [(socket.AF_INET, "0.0.0.0")]
    if socket.has_ipv6:
        addresses.append((socket.AF_INET6, "::"))
    for family, address in addresses:
        with socket.socket(family) as listener:
            if WINDOWS:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if family == socket.AF_INET6:
                listener.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
            try:
                listener.bind((address, port))
                listener.listen(1)
            except OSError as error:
                if error.errno in (97, 10047):
                    continue
                raise StackError(f"Port {port} is unavailable. Close the application using it and retry.") from error


def executable(name):
    found = shutil.which(name)
    if not found:
        raise StackError(f"{name} was not found. See the one-time setup in README.md.")
    return found


def command(args, *, cwd=ROOT, timeout=30, check=True, env=None):
    # CMD handles the installed npm/Maven batch shims. Pass their paths through
    # an environment variable and keep all arguments here fixed or tool-owned.
    args = [str(arg) for arg in args]
    if WINDOWS and Path(args[0]).suffix.lower() in (".cmd", ".bat"):
        env = dict(os.environ if env is None else env, MACHINEIOT_TOOL=args[0])
        tail = sp.list2cmdline(args[1:])
        args = f'"{os.environ.get("COMSPEC", "cmd.exe")}" /d /v:off /s /c ""%MACHINEIOT_TOOL%" {tail}"'
    try:
        result = sp.run(args, cwd=cwd, env=env, stdin=sp.DEVNULL, stdout=sp.PIPE,
                        stderr=sp.STDOUT, timeout=timeout, text=True, errors="replace")
    except sp.TimeoutExpired as error:
        raise StackError("A dependency command timed out. Check that its service is responding.") from error
    if check and result.returncode:
        raise StackError(f"{Path(str(args[0])).stem if isinstance(args, list) else 'Dependency command'} failed.")
    return result


def config():
    env_file = ROOT / ".env"
    if not env_file.is_file():
        raise StackError("The repository .env is missing. See the one-time setup in README.md.")
    for line in env_file.read_text(encoding="utf-8-sig").splitlines():
        entry = re.fullmatch(r"\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*", line)
        if entry:
            key, value = entry.groups()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                value = value[1:-1]
            os.environ[key] = value
    mode = os.environ.setdefault("FIREBASE_MODE", "local")
    project = os.environ.get("FIREBASE_PROJECT", "demo-machineiot")
    expected = {
        "SERVER_PORT": "8086", "AI_URL": LOCAL + ":8100", "FRONTEND_ORIGIN": WEB,
        "API_URL": "http://localhost:8086", "RTDB_ENABLED": "true",
        "VITE_FIREBASE_PROJECT": project, "VITE_FIREBASE_MODE": mode,
    }
    if mode == "local":
        if not re.fullmatch(r"demo-[a-z0-9-]+", project):
            raise StackError("Local FIREBASE_PROJECT must name a demo-* project.")
        expected.update({
            "FIREBASE_AUTH_EMULATOR_HOST": "127.0.0.1:9099",
            "FIREBASE_DATABASE_EMULATOR_HOST": "127.0.0.1:9000",
            "FIREBASE_DATABASE_URL": f"https://{project}-default-rtdb.firebaseio.com",
            "VITE_FIREBASE_EMULATOR": "true",
            "VITE_FIREBASE_DATABASE_URL": f"https://{project}-default-rtdb.firebaseio.com",
        })
    elif mode == "cloud":
        database = os.environ.get("FIREBASE_DATABASE_URL", "")
        if (project.startswith("demo-") or not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project)
                or not re.fullmatch(r"https://[a-z0-9-]+(?:[.][a-z0-9-]+)?[.](?:firebaseio[.]com|firebasedatabase[.]app)/?", database)):
            raise StackError("Set the cloud FIREBASE_PROJECT and Firebase HTTPS database URL.")
        for key in ("FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_DATABASE_EMULATOR_HOST"):
            if os.environ.pop(key, ""):
                raise StackError(f"Unset {key} for cloud mode.")
        if not all(os.environ.get(key) for key in ("VITE_FIREBASE_API_KEY", "VITE_FIREBASE_AUTH_DOMAIN", "VITE_FIREBASE_APP_ID")):
            raise StackError("Set the Firebase Web app configuration for cloud mode.")
        expected.update({"VITE_FIREBASE_DATABASE_URL": database, "VITE_FIREBASE_EMULATOR": "false",
                         "DEMO_ENABLED": "false"})
    else:
        raise StackError("FIREBASE_MODE must be local or cloud.")
    for key, value in expected.items():
        if os.environ.get(key, value) != value:
            raise StackError(f"{key} does not match the local stack configuration. See README.md.")
        os.environ[key] = value
    db_url = os.environ.get("DB_URL", "jdbc:mysql://localhost:3306/machineiot")
    if not re.fullmatch(r"jdbc:mysql://(?:localhost|127\.0\.0\.1):3306/machineiot(?:\?[^\s]*)?", db_url):
        raise StackError("DB_URL must point to the Compose MySQL database on local port 3306.")
    if not all(os.environ.get(key) for key in ("DB_PASSWORD", "AI_KEY")):
        raise StackError("Set DB_PASSWORD and AI_KEY in .env using your existing credentials.")
    return project


def stack_services(session):
    return SERVICES[1:-1] if session.get("mode") == "cloud" else SERVICES[1:]


def java17():
    names = ("java.exe", "javac.exe") if WINDOWS else ("java", "javac")
    java, javac = names
    roots = []
    if home := os.environ.get("JAVA_HOME"):
        roots.append(Path(home))
    if path := shutil.which(java):
        roots.append(Path(path).resolve().parents[1])
    if WINDOWS:
        locations = [Path(os.environ.get(key, "C:/Program Files")) for key in ("ProgramFiles", "ProgramW6432")]
        locations.append(Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Programs")
        for parent in locations:
            for vendor in ("Java", "Eclipse Adoptium", "Microsoft", "Amazon Corretto", "Zulu", "BellSoft", "Semeru"):
                roots.extend(sorted((parent / vendor).glob("*"), reverse=True))
        roots.extend(sorted((Path.home() / ".jdks").glob("*"), reverse=True))
    for root in dict.fromkeys(roots):
        binary = root / "bin" / java
        if binary.is_file() and (root / "bin" / javac).is_file():
            report = command([binary, "-version"], check=False)
            if report.returncode == 0 and re.search(r'version "17(?:[.\-"]|$)', report.stdout):
                os.environ["JAVA_HOME"] = str(root)
                os.environ["PATH"] = str(root / "bin") + os.pathsep + os.environ["PATH"]
                return binary
    raise StackError("A Java 17 JDK was not found. Install it or set JAVA_HOME to its installation directory.")


def firebase_cli():
    def entrypoint(item):
        path = Path(item.strip())
        for candidate in (path.resolve(), path.parent / "node_modules/firebase-tools/lib/bin/firebase.js",
                          path.parent.parent / "firebase-tools/lib/bin/firebase.js"):
            if candidate.name == "firebase.js" and candidate.is_file():
                return candidate
        return None

    if (found := shutil.which("firebase")) and (cli := entrypoint(found)):
        return cli
    npx = shutil.which("npx.cmd" if WINDOWS else "npx")
    if npx:
        lookup = "where.exe firebase.cmd" if WINDOWS else "command -v firebase"
        result = command([npx, "--offline", "--yes", f"--package=firebase-tools@{FIREBASE_VERSION}",
                          "-c", lookup], check=False)
        if result.returncode == 0:
            for item in result.stdout.splitlines():
                if cli := entrypoint(item):
                    return cli
    raise StackError(f"Firebase CLI is unavailable. Run npx --yes firebase-tools@{FIREBASE_VERSION} --version once.")


def docker_engine(*, launch=True):
    docker = executable("docker")
    context = command([docker, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).stdout.strip()
    endpoint = os.environ.get("DOCKER_HOST", context) if not os.environ.get("DOCKER_CONTEXT") else context
    if WINDOWS and endpoint.lower() not in ("npipe:////./pipe/docker_engine",
                                              "npipe:////./pipe/dockerdesktoplinuxengine"):
        raise StackError("Select a local Docker Desktop Linux engine context before continuing.")
    if not WINDOWS and not endpoint.startswith("unix://"):
        raise StackError("Select a local Docker engine context before continuing.")

    def ready():
        result = command([docker, "info", "--format", "{{.OSType}}"], timeout=8, check=False)
        return result.returncode == 0 and result.stdout.strip() == "linux"

    try:
        if ready():
            return docker, endpoint
    except StackError:
        pass
    if launch and WINDOWS:
        desktop = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Docker/Docker/Docker Desktop.exe"
        if not desktop.is_file():
            raise StackError("Docker Desktop was not found in Program Files. Start it manually and retry.")
        tasks = command(["tasklist.exe", "/FI", "IMAGENAME eq Docker Desktop.exe", "/FO", "CSV"], check=False)
        if '"Docker Desktop.exe"' not in tasks.stdout:
            say("Starting Docker Desktop.")
            sp.Popen([str(desktop)], stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
        say("Waiting for the Docker Desktop Linux engine.")
        def docker_ready():
            try:
                return ready()
            except StackError:
                return False
        wait_for("the Docker Desktop Linux engine", docker_ready, 180)
        return docker, endpoint
    raise StackError("The local Docker Linux engine is unavailable. Start Docker Desktop and retry.")


def compose(docker, *args, **kwargs):
    return command([docker, "compose", "--project-directory", ROOT, *args], **kwargs)


def mysql_container(docker, *, all_states=False):
    args = ["ps", "-q"]
    if all_states:
        args.append("-a")
    return compose(docker, *args, "mysql").stdout.strip()


def mysql_query(docker, sql):
    result = compose(docker, "exec", "-T", "mysql", "sh", "-c",
                     'export MYSQL_PWD="$MYSQL_PASSWORD"; exec mysql --batch --skip-column-names '
                     '--user="$MYSQL_USER" --database="$MYSQL_DATABASE" --execute="$1"', "mysql", sql)
    return result.stdout.splitlines()


def mysql_volume(docker, container):
    name = command([docker, "inspect", "--format",
                    '{{range .Mounts}}{{if eq .Destination "/var/lib/mysql"}}{{.Name}}{{end}}{{end}}',
                    container]).stdout.strip()
    if not name:
        raise StackError("The Compose MySQL container does not have its expected named data volume.")
    created = command([docker, "volume", "inspect", "--format", "{{.CreatedAt}}", name]).stdout.strip()
    return {"name": name, "created": created}


def mysql_users(docker):
    tables = mysql_query(docker, "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()")
    uids = set()
    if "users" in tables:
        has_origin = mysql_query(docker, """
            SELECT 1 FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='identity_origin'
            """)
        clause = " WHERE identity_origin='local'" if has_origin else ""
        uids = set(mysql_query(docker, "SELECT uid FROM users" + clause))
        if has_origin and not uids and mysql_query(docker, "SELECT 1 FROM users WHERE identity_origin='cloud' LIMIT 1"):
            return uids, False
    populated = bool(uids) or any(
        mysql_query(docker, f"SELECT 1 FROM {table} LIMIT 1")
        for table in ("companies", "machines", "devices", "sensor_readings") if table in tables
    )
    return uids, populated


def snapshot_users(folder, project):
    try:
        metadata = load(folder / "firebase-export-metadata.json")
        auth = folder / metadata["auth"]["path"]
        database = folder / metadata["database"]["path"]
        if not auth.resolve().is_relative_to(folder.resolve()) or not database.resolve().is_relative_to(folder.resolve()):
            raise ValueError
        accounts = load(auth / "accounts.json")
        if not (auth / "config.json").is_file() or not database.is_dir():
            raise ValueError
        for data in database.glob("*.json"):
            if data.stem not in (project, project + "-default-rtdb"):
                raise ValueError
            load(data)
        return {user["localId"] for user in accounts["users"]}
    except (ValueError, OSError, KeyError, TypeError) as error:
        raise StackError("The Firebase export is incomplete, unreadable, or for a different project.") from error


def snapshot_folder(record):
    run = record.get("run", "")
    name = record.get("snapshot", "firebase-export")
    if not re.fullmatch(r"[0-9a-f]{32}", run) or name not in ("firebase-export", "firebase-export-explicit"):
        raise StackError("Invalid Firebase snapshot reference.")
    return STATE / "runs" / run / name


def imported_snapshot(session, uids, populated):
    if SNAPSHOT.exists():
        record = load(SNAPSHOT)
        if any(record[key] != session[key] for key in ("project", "volume", "endpoint")):
            raise StackError("The saved Firebase data belongs to a different project or MySQL volume.")
        folder = snapshot_folder(record)
    elif (ROOT / ".firebase").exists():
        folder = ROOT / ".firebase"
    elif populated or DEMO_STATE.exists():
        raise StackError("Existing MySQL or demo data requires its matching Firebase export in .firebase.")
    else:
        return None
    if not uids.issubset(snapshot_users(folder, session["project"])):
        raise StackError("The Firebase export is missing accounts referenced by MySQL. Restore the matching export.")
    return folder


def auth_users(project):
    url = LOCAL + f":9099/identitytoolkit.googleapis.com/v1/projects/{project}/accounts:batchGet"
    users = []
    query = {"maxResults": 1000}
    while True:
        page = http(url + "?" + urlencode(query), headers={"Authorization": "Bearer owner"})
        users.extend(page.get("users", []))
        if not (token := page.get("nextPageToken")):
            return users
        query["nextPageToken"] = token


def firebase_ready(project):
    http(LOCAL + ":9099/", expect_json=False)
    result = http(LOCAL + f":9000/.json?shallow=true&ns={project}-default-rtdb", headers={"Authorization": "Bearer owner"})
    return result is None or isinstance(result, dict)


def launch_firebase(session, folder, node, cli):
    directory = run_dir(session) / "firebase"
    directory.mkdir()
    shutil.copyfile(ROOT / "firebase.json", directory / "firebase.json")
    (directory / "firebase").mkdir()
    shutil.copyfile(ROOT / "firebase/database.rules.json", directory / "firebase/database.rules.json")
    args = [node, "-e", FIREBASE_BOOTSTRAP, "--", directory / "stop", cli, "emulators:start",
            "--non-interactive", "--project", session["project"], "--only", "auth,database",
            "--export-on-exit", run_dir(session) / "firebase-export"]
    if folder is not None:
        args.extend(["--import", folder])
    return launch(session, "firebase", args, directory)


def run_dir(session):
    return STATE / "runs" / session["run"]


def service_dir(session, name):
    return run_dir(session) / name


def launch(session, name, args, cwd=ROOT):
    directory = service_dir(session, name)
    directory.mkdir(exist_ok=True)
    for marker in ("stop", "ready.json", "exit.json"):
        (directory / marker).unlink(missing_ok=True)
    options = {"creationflags": sp.DETACHED_PROCESS | sp.CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
    worker = sp.Popen([sys.executable, __file__, "worker", str(directory), name, str(cwd), *map(str, args)],
                      stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL, **options)
    wait_for(name + " process", (directory / "ready.json").is_file, 20, worker)
    return worker


def running(directory):
    if not directory.is_dir():
        return False
    try:
        with lock(directory / "worker.lock"):
            return False
    except StackError:
        return True


def stop_worker(session, name, timeout):
    directory = service_dir(session, name)
    if not directory.is_dir():
        return False
    (directory / "stop").touch()
    if running(directory):
        say(f"Stopping {name}.")
        wait_for(name + " to stop", lambda: not running(directory), timeout)
    result = directory / "exit.json"
    return result.is_file() and load(result)["clean"]


def validated_snapshot(session, uids, name):
    record = {key: session[key] for key in ("project", "volume", "endpoint", "run")}
    record["snapshot"] = name
    folder = snapshot_folder(record)
    try:
        if not uids.issubset(snapshot_users(folder, session["project"])):
            return None
        if SNAPSHOT.exists():
            previous = snapshot_folder(load(SNAPSHOT))
        else:
            previous = ROOT / ".firebase"
        if previous.exists() and database_export_files(previous) and not database_export_files(folder):
            return None
    except (StackError, ValueError, KeyError, OSError):
        return None
    return record


def database_export_files(folder):
    metadata = load(folder / "firebase-export-metadata.json")
    database = (folder / metadata["database"]["path"]).resolve()
    if not database.is_relative_to(folder.resolve()):
        raise StackError("Invalid Firebase database export path.")
    return list(database.glob("*.json"))


def stage_firebase_snapshot(session, uids):
    name = "firebase-export-explicit"
    if (record := validated_snapshot(session, uids, name)) is not None:
        # A retry while Firebase is still live must export current state, not promote this copy.
        if not running(service_dir(session, "firebase")):
            return record
    if not running(service_dir(session, "firebase")):
        return validated_snapshot(session, uids, "firebase-export")
    folder = run_dir(session) / name
    if folder.exists():
        folder.rename(run_dir(session) / ("firebase-export-attempt-" + uuid4().hex))
    try:
        say("Exporting Firebase into a new staging directory before stopping the emulator.")
        result = command([executable("node"), firebase_cli(), "emulators:export", folder,
                          "--project", session["project"], "--non-interactive"],
                         cwd=service_dir(session, "firebase"), timeout=150, check=False)
        write_log(LOGS / "firebase-export.log", result.stdout.splitlines(keepends=True))
        if result.returncode == 0:
            return validated_snapshot(session, uids, name)
    except (StackError, OSError):
        say("Live export unavailable. Trying Firebase’s graceful export on exit.")
    return None


def stop_stack(session):
    container = session.get("mysql")
    docker = None
    if container:
        docker, endpoint = docker_engine(launch=False)
        if session["endpoint"] != endpoint or container != mysql_container(docker, all_states=True):
            raise StackError("Restore the Docker context and MySQL container used to start MachineIOT before stopping.")
    for name in SERVICES[:-1]:
        stop_worker(session, name, timeout=90 if name == "demo" else 45)
    directory = service_dir(session, "firebase")
    if session.get("mode") != "cloud" and directory.is_dir():
        if session.get("import_verified"):
            uids, _ = mysql_users(docker)
            record = stage_firebase_snapshot(session, uids)
            clean = stop_worker(session, "firebase", timeout=180)
            if record is None and clean:
                record = validated_snapshot(session, uids, "firebase-export")
            if record is None:
                raise StackError("Firebase export could not be validated. MySQL and the last verified snapshot are preserved. "
                                 "See the recovery instructions before restarting.")
            save(SNAPSHOT, record)
            say("Saved Firebase Authentication and Realtime Database data.")
        else:
            stop_worker(session, "firebase", timeout=180)
    if container and session.get("stop_mysql", True):
        say("Stopping the MachineIOT MySQL container.")
        command([docker, "stop", "--time", "30", container], timeout=60)
    ACTIVE.unlink()
    say("MachineIOT stopped.")


def build_backend(maven):
    say("Building the Spring Boot backend with the installed Maven and Java 17.")
    result = command([maven, "-B", "-ntp", "-DskipTests", "-f", "backend/pom.xml", "package"],
                     timeout=600, check=False)
    write_log(LOGS / "backend-build.log", result.stdout.splitlines(keepends=True))
    if result.returncode:
        raise StackError("The backend build failed. See logs/backend-build.log.")
    jars = list((ROOT / "backend/target").glob("machineiot-*.jar"))
    if len(jars) != 1:
        raise StackError("Expected one runnable MachineIOT JAR in backend/target. Check the Maven build output.")
    return jars[0]


def start_stack(project):
    mode = os.environ.get("FIREBASE_MODE", "local")
    local = mode == "local"
    if ACTIVE.exists():
        session = load(ACTIVE)
        if (session["project"] == project and session.get("mode", "local") == mode and
                all(running(service_dir(session, name)) for name in stack_services(session))):
            try:
                wait_for("the existing stack", lambda: (not local or firebase_ready(project)) and
                         http(LOCAL + ":8100/health").get("status") == "up" and
                         http(HEALTH).get("database") == 1 and frontend_ready(), 8)
            except StackError as error:
                raise StackError("The managed stack is unhealthy. Run stop.bat before restarting.") from error
            say("MachineIOT is already running.")
            return session
        raise StackError("An earlier MachineIOT run needs shutdown. Run stop.bat before restarting.")

    if not PYTHON.is_file() or not (ROOT / "frontend/node_modules/vite/bin/vite.js").is_file():
        raise StackError("The Python virtual environment or frontend dependencies are missing. See README.md.")
    java = java17()
    node = executable("node")
    maven = executable("mvn.cmd" if WINDOWS else "mvn")
    cli = firebase_cli() if local else None
    for port in ((9099, 9000) if local else ()) + (8100, 8086, 5173):
        available_port(port)
    docker, endpoint = docker_engine()
    if not mysql_container(docker):
        available_port(3306)
    jar = build_backend(maven)
    session = {"run": uuid4().hex, "project": project, "mode": mode, "endpoint": endpoint,
               "stop_mysql": not bool(mysql_container(docker))}
    run_dir(session).mkdir(parents=True)
    save(ACTIVE, session)
    try:
        if not mysql_container(docker, all_states=True):
            say("Creating the project MySQL container and its persistent volume.")
            result = compose(docker, "create", "--no-recreate", "mysql", timeout=300, check=False)
            write_log(LOGS / "mysql.log", result.stdout.splitlines(keepends=True))
            if result.returncode:
                raise StackError("Could not create the MySQL container. See logs/mysql.log.")
        container = mysql_container(docker, all_states=True)
        session["mysql"] = container
        save(ACTIVE, session)
        say("Starting MySQL and waiting for its health check.")
        result = compose(docker, "up", "-d", "--no-recreate", "--wait", "--wait-timeout", "120", "mysql",
                         timeout=180, check=False)
        write_log(LOGS / "mysql.log", result.stdout.splitlines(keepends=True))
        if result.returncode:
            raise StackError("MySQL did not become healthy. See logs/mysql.log and check port 3306.")
        session["volume"] = mysql_volume(docker, container)
        session["volume"]["server"] = mysql_query(docker, "SELECT @@server_uuid")[0]
        save(ACTIVE, session)
        if local:
            uids, populated = mysql_users(docker)
            folder = imported_snapshot(session, uids, populated)
            say("Starting Firebase Authentication and Realtime Database.")
            firebase = launch_firebase(session, folder, node, cli)
            wait_for("Firebase Auth and Realtime Database", lambda: firebase_ready(project), 180, firebase)
            expected_users = snapshot_users(folder, project) if folder is not None else uids
            if not expected_users.issubset({user["localId"] for user in auth_users(project)}):
                raise StackError("Firebase did not load all accounts from the matching export.")
            session["import_verified"] = True
            save(ACTIVE, session)
        say("Starting the Python AI service on port 8100.")
        ai = launch(session, "ai", [PYTHON, "-m", "uvicorn", "main:app", "--host", "127.0.0.1",
                                    "--port", "8100"], ROOT / "ai-service")
        wait_for("FastAPI", lambda: http(LOCAL + ":8100/health").get("status") == "up", 60, ai)
        say("Starting the Spring Boot backend on port 8086.")
        backend = launch(session, "backend", [java, "-jar", jar])
        wait_for("Spring Boot and MySQL migrations", lambda: http(HEALTH).get("database") == 1, 120, backend)
        say("Starting the React frontend on port 5173.")
        frontend = launch(session, "frontend", [node, "node_modules/vite/bin/vite.js"], ROOT / "frontend")
        wait_for("React and its API proxy", frontend_ready, 60, frontend)
    except (Exception, KeyboardInterrupt):
        say("Startup did not finish. Stopping the services started by this run.")
        if not session.get("mysql") and session["stop_mysql"]:
            session["mysql"] = mysql_container(docker, all_states=True)
            save(ACTIVE, session)
        try:
            stop_stack(session)
        except (StackError, OSError) as shutdown_error:
            say(f"Automatic shutdown stopped safely: {shutdown_error}")
        raise
    return session


def frontend_ready():
    return (b"<title>MachineIOT" in http(LOCAL + ":5173", expect_json=False)
            and http(LOCAL + ":5173/api/health").get("database") == 1)


def demo_start(session):
    directory = service_dir(session, "demo")
    if running(directory):
        say("Demo mode is already publishing synthetic telemetry.")
        return
    from demo import BASE, EMAILS, call, login

    fresh = not DEMO_STATE.exists()
    if fresh:
        accounts = auth_users(session["project"])
        if any(user.get("email", "").lower() in EMAILS for user in accounts):
            raise StackError("Demo accounts already exist, but .demo.local.json is missing. Restore the existing file.")
        docker, _ = docker_engine(launch=False)
        if mysql_query(docker, "SELECT 1 FROM companies WHERE name IN ('Forge Industries','Harbor Works') LIMIT 1"):
            raise StackError("Demo companies already exist. Restore their matching .demo.local.json before publishing.")
        say("Seeding the demonstration companies for the first time.")
        result = command([PYTHON, "scripts/demo.py", "seed"], check=False, timeout=300)
        # The seed command may fail after creating some records. Its raw
        # Firebase and API responses can contain credentials.
        if result.returncode:
            raise StackError("Demo setup did not finish. Existing records were preserved. See README.md.")
    try:
        state = load(DEMO_STATE)
        if not state["companies"] or not state["password"]:
            raise ValueError
        for group in state["companies"]:
            token = login(group["email"], state["password"])
            memberships = call(BASE + "/me", token=token)["memberships"]
            if not any(member["id"] == group["id"] for member in memberships):
                raise ValueError
            devices = {device["id"]: device for device in call(BASE + "/devices", token=token, company=group["id"])}
            if not group["devices"] or any(
                not device["credential"] or
                devices[device["id"]]["machine_id"] != device["machine"] or
                not devices[device["id"]]["synthetic"] or not devices[device["id"]]["active"]
                for device in group["devices"]
            ):
                raise ValueError
    except (ValueError, KeyError, TypeError, OSError, RuntimeError) as error:
        raise StackError("The saved demo login or device assignments do not match this stack. "
                         "Check the existing demo data before retrying.") from error
    directory.mkdir(exist_ok=True)
    published = directory / "published"
    published.unlink(missing_ok=True)
    args = [PYTHON, "-u", "scripts/demo.py", "publish", "--scenario", "combined",
            "--stop-file", directory / "stop", "--ready-file", published]
    if fresh:
        args.append("--calibrate")
    say("DEMO MODE: starting the combined deterioration publisher with synthetic telemetry.")
    worker = launch(session, "demo", args)
    wait_for("the first synthetic telemetry cycle", published.is_file, 90, worker)


def secrets_for_log():
    protected = [value for key, value in os.environ.items()
                 if value and re.search(r"PASSWORD|PASSWD|TOKEN|SECRET|CREDENTIAL|(?:^|_)KEY$", key, re.I)]
    if DEMO_STATE.is_file():
        try:
            demo = load(DEMO_STATE)
            protected.append(demo["password"])
            protected.extend(device["credential"] for group in demo["companies"] for device in group["devices"])
        except (OSError, TypeError, ValueError, KeyError):
            pass
    return sorted({value for value in protected if isinstance(value, str) and value}, key=len, reverse=True)


def write_log(path, output):
    secrets = secrets_for_log()
    with path.open("w", encoding="utf-8", errors="replace") as handle:
        for line in output:
            for value in secrets:
                line = line.replace(value, "[redacted]")
            line = re.sub(r"\x1b\[[0-9;]*m", "", line)
            line = re.sub(r"eyJ[\w-]+\.[\w-]+\.[\w-]*", "[redacted]", line)
            line = re.sub(r'(?i)([?&](?:oobCode|auth|key|token)=)[^&\s"<>]+', r"\1[redacted]", line)
            line = re.sub(r"(?i)(bearer\s+)[\w./+=-]+", r"\1[redacted]", line)
            handle.write(line)
            handle.flush()


def windows_job():
    # The detached worker joins its own job before it starts its service.
    # Descendants inherit the job, and Windows cleans them up if the worker dies.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)

    class BasicLimits(ctypes.Structure):
        _fields_ = [("process_time", ctypes.c_int64), ("job_time", ctypes.c_int64),
                    ("flags", wintypes.DWORD), ("min_working_set", ctypes.c_size_t),
                    ("max_working_set", ctypes.c_size_t), ("active_limit", wintypes.DWORD),
                    ("affinity", ctypes.c_size_t), ("priority", wintypes.DWORD), ("scheduling", wintypes.DWORD)]

    class ExtendedLimits(ctypes.Structure):
        _fields_ = [("basic", BasicLimits), ("io", ctypes.c_uint64 * 6),
                    ("memory", ctypes.c_size_t * 4)]

    kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    kernel.CreateJobObjectW.restype = wintypes.HANDLE
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    job = kernel.CreateJobObjectW(None, None)
    limits = ExtendedLimits()
    limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not job or not kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
        raise ctypes.WinError(ctypes.get_last_error())
    if not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess()):
        raise ctypes.WinError(ctypes.get_last_error())
    # The worker owns the only job handle. The OS closes it on exit.


def interrupt(child):
    if not WINDOWS:
        os.killpg(child.pid, signal.SIGINT)
        return
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    if not kernel.AttachConsole(child.pid):
        if child.poll() is None:
            raise ctypes.WinError(ctypes.get_last_error())
        return
    try:
        # The calling worker temporarily shares this private console.
        if not kernel.SetConsoleCtrlHandler(None, True) or not kernel.GenerateConsoleCtrlEvent(0, 0):
            raise ctypes.WinError(ctypes.get_last_error())
        time.sleep(0.5)
    finally:
        kernel.FreeConsole()


def supervise(directory, name, cwd, args):
    with lock(directory / "worker.lock"):
        if (directory / "stop").exists():
            return
        log = LOGS / (name + ".log")
        try:
            options = {"start_new_session": True}
            if WINDOWS:
                try:
                    windows_job()
                except OSError:
                    # Nested jobs can be denied by Windows Terminal or managed desktop tooling.
                    # The lock, stop marker and private child console still track the owned service.
                    say("Windows Job containment unavailable; using private console supervision.")
                    with log.open("a", encoding="utf-8") as handle:
                        handle.write("Windows Job containment unavailable; worker will stop its private child console.\n")
                startup = sp.STARTUPINFO()
                startup.dwFlags |= sp.STARTF_USESHOWWINDOW
                startup.wShowWindow = 0  # SW_HIDE
                options = {"creationflags": sp.CREATE_NEW_CONSOLE, "startupinfo": startup}
            child = sp.Popen(args, cwd=cwd, stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.STDOUT,
                             text=True, errors="replace", **options)
            from threading import Thread
            output = Thread(target=write_log, args=(log, child.stdout), daemon=True)
            output.start()
            save(directory / "ready.json", {"worker": os.getpid(), "service": child.pid})
            marker = directory / "stop"
            interrupted = False
            while child.poll() is None:
                if marker.exists() and not interrupted and name not in ("demo", "firebase"):
                    interrupt(child)
                    interrupted = True
                time.sleep(0.25)
            output.join(timeout=3)
            save(directory / "exit.json", {"clean": marker.exists() and child.returncode == 0})
        except OSError as error:
            with log.open("a", encoding="utf-8") as handle:
                handle.write(f"MachineIOT could not launch or signal the service (OS error {error.errno}).\n")
            raise


def recover_stale_state(session):
    if any(running(service_dir(session, name)) for name in SERVICES):
        raise StackError("A MachineIOT worker is still active. Use normal shutdown.")
    local = session.get("mode", "local") == "local"
    for port in ((9099, 9000) if local else ()) + (8100, 8086, 5173):
        available_port(port)
    docker, endpoint = docker_engine(launch=False)
    container = mysql_container(docker, all_states=True)
    if not container or container != session.get("mysql") or endpoint != session.get("endpoint"):
        raise StackError("Cannot verify the MySQL data associated with this stale run.")
    if not mysql_container(docker):
        raise StackError("Start the existing MySQL container before recovery so its data can be verified.")
    volume = mysql_volume(docker, container)
    volume["server"] = mysql_query(docker, "SELECT @@server_uuid")[0]
    if volume != session.get("volume"):
        raise StackError("The current MySQL volume does not match the stale run.")
    if local:
        uids, populated = mysql_users(docker)
        record = stage_firebase_snapshot(session, uids)
        if record is not None:
            save(SNAPSHOT, record)
        else:
            if not populated and not uids:
                imported_snapshot(session, uids, False)
            else:
                imported_snapshot(session, uids, True)
    destination = run_dir(session) / ("recovered-active-" + uuid4().hex + ".json")
    ACTIVE.rename(destination)
    say("Archived stale launcher state. Existing MySQL and Firebase exports were preserved. Run start.bat.")


def keep_manager_visible(session):
    if not WINDOWS:
        return
    say("Keep this window open while using MachineIOT. Run stop.bat from another window for graceful shutdown.")
    try:
        while ACTIVE.exists() and load(ACTIVE).get("run") == session["run"]:
            failed = [name for name in stack_services(session) if not running(service_dir(session, name))]
            if failed:
                raise StackError("Managed service exited: " + ", ".join(failed) + ". Check logs and run stop.bat.")
            time.sleep(2)
    except KeyboardInterrupt:
        with lock(STATE / "manager.lock"):
            if ACTIVE.exists() and load(ACTIVE).get("run") == session["run"]:
                stop_stack(load(ACTIVE))


def main(action):
    if action not in ("start", "demo", "stop", "recover"):
        raise StackError("Choose start, demo, or stop.")
    STATE.mkdir(exist_ok=True)
    LOGS.mkdir(exist_ok=True)
    with lock(STATE / "manager.lock"):
        if action in ("stop", "recover") and not ACTIVE.exists():
            say("There is no managed MachineIOT stack to stop.")
            return
        project = config()
        if action in ("stop", "recover"):
            session = load(ACTIVE)
            if session["project"] != project or session.get("mode", "local") != os.environ["FIREBASE_MODE"]:
                raise StackError("Restore the Firebase project used at startup before stopping MachineIOT.")
            if action == "recover":
                recover_stale_state(session)
            else:
                stop_stack(session)
            return
        if action == "demo" and (os.environ["FIREBASE_MODE"] != "local" or os.environ.get("DEMO_ENABLED", "").lower() != "true"):
            raise StackError("Set DEMO_ENABLED=true in the local .env to run the synthetic publisher.")
        session = start_stack(project)
        if action == "demo":
            demo_start(session)
        elif running(service_dir(session, "demo")):
            say("DEMO MODE is already active and the publisher is still running.")
        else:
            say("Normal mode. The synthetic telemetry publisher is stopped.")
        say(f"MachineIOT is ready at {WEB}. Logs are in the logs directory.")
        try:
            if WINDOWS:
                os.startfile(WEB)
            elif os.environ.get("DISPLAY"):
                webbrowser.open(WEB)
        except OSError:
            say(f"Could not open the browser automatically. Open {WEB} in your browser.")
    keep_manager_visible(session)


if __name__ == "__main__":
    try:
        if sys.argv[1] == "worker":
            supervise(Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]), sys.argv[5:])
        else:
            main(sys.argv[1])
    except StackError as error:
        say(f"MachineIOT: {error}")
        sys.exit(1)
    except KeyboardInterrupt:
        say("MachineIOT operation interrupted. Run stop.bat to finish shutdown if necessary.")
        sys.exit(1)
    except (OSError, ValueError, KeyError):
        say("MachineIOT could not read local configuration or launch a dependency. "
            "Check .env, the local state, and the service logs.")
        sys.exit(1)
