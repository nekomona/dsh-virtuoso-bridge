#!/usr/bin/env python3
"""One read-only server resource sample for a ``wait_for_resource`` watch.

Prints exactly one JSON object on the last stdout line::

    {"ok": true,
     "metrics": {"load1": 0.4, "load5": 0.3, "memFreeBytes": 1234,
                 "disks": {"/scratch": {"freeBytes": 1, "freeRatio": 0.5}},
                 "quotaState": "ok"}}

A metric the server does not report is simply absent, so a watch on it can never
be satisfied by a missing reading. Nothing here writes, deploys, selects an
instance or touches daemon state.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

_THIS = Path(__file__).resolve()
_RUNTIME_DIR = _THIS.parent
if str(_RUNTIME_DIR) not in sys.path:
    sys.path.insert(0, str(_RUNTIME_DIR))

_LOAD = """if [ -r /proc/loadavg ]; then
  read -r l1 l5 _ < /proc/loadavg
  echo "load1 $l1"
  echo "load5 $l5"
fi"""

_MEMORY = """if [ -r /proc/meminfo ]; then
  awk '/^MemAvailable:/ { printf "memFreeBytes %d\\n", $2 * 1024; found = 1; exit } END { if (!found) exit 1 }' /proc/meminfo \\
    || awk '/^MemFree:/ { printf "memFreeBytes %d\\n", $2 * 1024 }' /proc/meminfo
fi"""

_QUOTA = """if command -v quota >/dev/null 2>&1; then
  if quota -q 2>/dev/null | grep -q '\\*'; then
    echo "quotaState exceeded"
  else
    echo "quotaState ok"
  fi
else
  echo "quotaState unknown"
fi"""


def _quote(value: str) -> str:
    """Single-quote a value for the remote shell."""
    return "'" + str(value).replace("'", "'\\''") + "'"


def _remote_script(paths: list[str]) -> str:
    parts = [_LOAD, _MEMORY]
    for path in paths:
        parts.append(f"echo path {_quote(path)}")
        parts.append(f"df -Pk {_quote(path)} 2>/dev/null | tail -n 1")
    parts.append(_QUOTA)
    return "\n".join(parts)


def _number(value: str):
    try:
        parsed = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return int(parsed) if parsed.is_integer() else parsed


def _parse_df(line: str):
    """One ``df -Pk`` row, read from its capacity column so a long name cannot shift it."""
    fields = line.split()
    capacity = next((index for index, value in enumerate(fields) if value.endswith("%")), None)
    if capacity is None or capacity < 3:
        return None
    try:
        available_kb = int(fields[capacity - 1])
        total_kb = int(fields[capacity - 3])
    except (TypeError, ValueError):
        return None
    entry = {"freeBytes": available_kb * 1024}
    if total_kb > 0:
        entry["freeRatio"] = round(available_kb / total_kb, 6)
    return entry


def _parse(output: str) -> dict:
    metrics: dict = {}
    disks: dict = {}
    current = None
    for raw in (output or "").splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("load1 "):
            value = _number(line[6:])
            if value is not None:
                metrics["load1"] = value
        elif line.startswith("load5 "):
            value = _number(line[6:])
            if value is not None:
                metrics["load5"] = value
        elif line.startswith("memFreeBytes "):
            value = _number(line[13:])
            if value is not None:
                metrics["memFreeBytes"] = value
        elif line.startswith("quotaState "):
            state = line[11:].strip()
            if state in ("ok", "exceeded", "unknown"):
                metrics["quotaState"] = state
        elif line.startswith("path "):
            current = line[5:].strip()
        elif current is not None:
            entry = _parse_df(line)
            if entry is not None:
                disks[current] = entry
            current = None
    if disks:
        metrics["disks"] = disks
    return metrics


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", default="default")
    parser.add_argument("--env-file", default="")
    parser.add_argument("--timeout", type=float, default=20.0)
    parser.add_argument("--path", action="append", default=[])
    args = parser.parse_args()
    started = time.monotonic()
    payload: dict = {"ok": False, "metrics": {}, "paths": list(args.path)}
    ssh = None
    try:
        from vb_plugin_env import _runner, isolate_runtime_env

        isolate_runtime_env(args.env_file)
        from virtuoso_bridge.transport.tunnel import SSHClient

        ssh = SSHClient.from_env(keep_remote_files=True, profile=args.profile)
        runner = _runner(ssh) or ssh
        result = runner.run_command(_remote_script(list(args.path)), timeout=args.timeout)
        output = getattr(result, "stdout", "") or ""
        code = getattr(result, "returncode", 0)
        if code not in (0, None):
            detail = (getattr(result, "stderr", "") or output or f"the probe command exited with {code}").strip()
            payload["error"] = detail[-2000:]
        else:
            payload["ok"] = True
            payload["metrics"] = _parse(output)
    except Exception as error:  # noqa: BLE001 - report the failure as data
        payload["error"] = f"{type(error).__name__}: {error}"
    finally:
        if ssh is not None:
            try:
                ssh.close()
            except Exception:  # noqa: BLE001 - best effort cleanup
                pass
    payload["elapsedMs"] = round((time.monotonic() - started) * 1000)
    print(json.dumps(payload))
    return 0


if __name__ == "__main__":
    sys.exit(main())
