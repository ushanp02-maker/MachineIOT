import importlib.util
import json
from pathlib import Path
from threading import Thread
import sys

import pytest

spec = importlib.util.spec_from_file_location("local_stack", Path(__file__).with_name("local-stack.py"))
stack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stack)


def export(folder, *, account="operator", database=True):
    (folder / "auth").mkdir(parents=True)
    (folder / "database").mkdir()
    stack.save(folder / "firebase-export-metadata.json", {"auth": {"path": "auth"}, "database": {"path": "database"}})
    stack.save(folder / "auth/accounts.json", {"users": [{"localId": account}]})
    stack.save(folder / "auth/config.json", {})
    if database:
        stack.save(folder / "database/demo-machineiot.json", {"telemetry": True})


def test_snapshot_validation_preserves_previous_data(tmp_path, monkeypatch):
    monkeypatch.setattr(stack, "STATE", tmp_path)
    monkeypatch.setattr(stack, "ROOT", tmp_path)
    monkeypatch.setattr(stack, "SNAPSHOT", tmp_path / "firebase.json")
    session = {"run": "a" * 32, "project": "demo-machineiot", "volume": "mysql", "endpoint": "local"}
    export(tmp_path / ".firebase")
    folder = stack.run_dir(session) / "firebase-export-explicit"
    export(folder, database=False)
    assert stack.validated_snapshot(session, {"operator"}, "firebase-export-explicit") is None
    stack.save(folder / "database/demo-machineiot.json", {"telemetry": True})
    assert stack.validated_snapshot(session, {"missing-account"}, "firebase-export-explicit") is None
    record = stack.validated_snapshot(session, {"operator"}, "firebase-export-explicit")
    assert record["snapshot"] == "firebase-export-explicit"
    assert not stack.SNAPSHOT.exists()
    with pytest.raises(stack.StackError):
        stack.snapshot_folder({**record, "run": "../other"})


def test_recovery_refuses_live_worker(monkeypatch):
    monkeypatch.setattr(stack, "running", lambda _: True)
    with pytest.raises(stack.StackError, match="still active"):
        stack.recover_stale_state({"run": "a" * 32})


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX process-group lifecycle test")
def test_worker_can_start_stop_and_restart(tmp_path, monkeypatch):
    monkeypatch.setattr(stack, "LOGS", tmp_path)
    directory = tmp_path / "worker"
    directory.mkdir()
    program = """import signal, sys, time
signal.signal(signal.SIGINT, lambda *_: sys.exit(0))
print('worker running', flush=True)
while True: time.sleep(.1)
"""
    pids = []
    for _ in range(2):
        for name in ("ready.json", "exit.json", "stop"):
            (directory / name).unlink(missing_ok=True)
        thread = Thread(target=stack.supervise, args=(directory, "backend", tmp_path, [sys.executable, "-c", program]))
        thread.start()
        try:
            stack.wait_for("test child", lambda: (directory / "ready.json").exists(), 5)
            pid = stack.load(directory / "ready.json")["service"]
            pids.append(pid)
            stack.wait_for("child signal handler", lambda: (tmp_path / "backend.log").exists()
                           and "worker running" in (tmp_path / "backend.log").read_text(), 5)
            (directory / "stop").touch()
        finally:
            (directory / "stop").touch()
            thread.join(timeout=8)
        assert not thread.is_alive()
        assert json.loads((directory / "exit.json").read_text())["clean"]
    assert pids[0] != pids[1]


def test_stack_configuration_keeps_local_default_and_skips_cloud_emulators(tmp_path, monkeypatch):
    monkeypatch.setattr(stack, "ROOT", tmp_path)
    monkeypatch.setattr(stack.os, "environ", {})
    env = tmp_path / ".env"
    env.write_text("DB_PASSWORD=test\nAI_KEY=test\n")
    assert stack.config() == "demo-machineiot"
    assert stack.os.environ["FIREBASE_AUTH_EMULATOR_HOST"] == "127.0.0.1:9099"
    assert stack.stack_services({})[-1] == "firebase"

    monkeypatch.setattr(stack.os, "environ", {})
    env.write_text("""DB_PASSWORD=test
AI_KEY=test
FIREBASE_MODE=cloud
FIREBASE_PROJECT=coursework-machine
FIREBASE_DATABASE_URL=https://coursework-machine-default-rtdb.firebaseio.com
VITE_FIREBASE_API_KEY=test
VITE_FIREBASE_AUTH_DOMAIN=coursework-machine.firebaseapp.com
VITE_FIREBASE_APP_ID=test
FIREBASE_AUTH_EMULATOR_HOST=
FIREBASE_DATABASE_EMULATOR_HOST=
""")
    assert stack.config() == "coursework-machine"
    assert "FIREBASE_AUTH_EMULATOR_HOST" not in stack.os.environ
    assert stack.os.environ["VITE_FIREBASE_MODE"] == "cloud"
    assert stack.stack_services({"mode": "cloud"}) == ("frontend", "backend", "ai")
