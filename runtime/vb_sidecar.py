#!/usr/bin/env python3
"""virtuoso-bridge sidecar: one long-lived JSON-RPC runtime per connection.

The DSH plugin owns this process.  It keeps the SSH tunnel, the deployed
RamIC daemon handshake and the Python object graph alive between agent tool
calls, so the agent never has to recreate an environment or a tunnel.

Protocol: newline-delimited JSON on stdin/stdout.  One request per line::

    {"id": "1", "method": "connect", "params": {...}}

One response per line::

    {"id": "1", "ok": true, "result": {...}}
    {"id": "1", "ok": false, "error": {"message": "...", "kind": "..."}}

Unsolicited events are emitted as ``{"event": "...", ...}`` and never carry
an ``id``.  stdout is reserved for the protocol; diagnostics go to stderr.

The process is deliberately dependency-free beyond virtuoso-bridge itself:
the plugin installs this directory's sibling ``virtuoso-bridge-lite`` checkout into an
isolated virtual environment and runs this file with that interpreter.
"""

from __future__ import annotations

import argparse
import base64
import dataclasses
import enum
import inspect
import json
import os
import shlex
import sys
import threading
import time
import traceback
from pathlib import Path
from typing import Any, Mapping

_THIS = Path(__file__).resolve()
if os.environ.get("VB_FORCE_VENDOR_SRC") == "1":
    _VENDOR_SRC = _THIS.parent.parent / "virtuoso-bridge-lite" / "src"
    if _VENDOR_SRC.is_dir() and str(_VENDOR_SRC) not in sys.path:
        sys.path.insert(0, str(_VENDOR_SRC))

MAX_INLINE_CHARS = 1_500_000
MAX_DESCRIBE_METHODS = 400
MAX_DESCRIBE_DEPTH = 3

_WRITE_LOCK = threading.Lock()
# The bridge and the daemon client print progress with plain ``print()``.
# Keep a private duplicate of the original stdout for the JSON protocol and
# route fd 1 to stderr so library output can never corrupt a response.
_PROTOCOL_FD: int | None = None


# --------------------------------------------------------------------------
# JSON conversion
# --------------------------------------------------------------------------


def _bytes_payload(value: bytes) -> dict[str, Any]:
    encoded = base64.b64encode(value).decode("ascii")
    if len(encoded) <= 200_000:
        return {"$type": "bytes", "encoding": "base64", "data": encoded, "size": len(value)}
    return {"$type": "bytes", "encoding": "omitted", "size": len(value)}


def jsonable(value: Any, _depth: int = 0, _seen: set[int] | None = None) -> Any:
    """Convert arbitrary bridge results into strict JSON values."""
    if _depth > 12:
        return {"$type": "truncated", "reason": "depth"}
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, enum.Enum):
        return jsonable(value.value, _depth + 1)
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return _bytes_payload(bytes(value))
    if _seen is None:
        _seen = set()
    marker = id(value)
    if marker in _seen:
        return {"$type": "cycle", "class": type(value).__name__}
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        _seen.add(marker)
        try:
            return {
                "$type": type(value).__name__,
                **{
                    field.name: jsonable(getattr(value, field.name), _depth + 1, _seen)
                    for field in dataclasses.fields(value)
                },
            }
        finally:
            _seen.discard(marker)
    if hasattr(value, "model_dump") and callable(getattr(value, "model_dump")):
        _seen.add(marker)
        try:
            return jsonable(value.model_dump(), _depth + 1, _seen)
        finally:
            _seen.discard(marker)
    if isinstance(value, Mapping):
        _seen.add(marker)
        try:
            return {str(key): jsonable(item, _depth + 1, _seen) for key, item in value.items()}
        finally:
            _seen.discard(marker)
    if isinstance(value, (list, tuple, set, frozenset)):
        _seen.add(marker)
        try:
            return [jsonable(item, _depth + 1, _seen) for item in value]
        finally:
            _seen.discard(marker)
    if inspect.isclass(value) or inspect.ismodule(value) or inspect.isfunction(value):
        return {"$type": "reference", "name": getattr(value, "__qualname__", repr(value))}
    return {"$type": "repr", "class": type(value).__name__, "value": repr(value)[:4000]}


def decode_arg(value: Any) -> Any:
    """Decode explicit markers supplied by the agent for rich Python values."""
    if isinstance(value, list):
        return [decode_arg(item) for item in value]
    if isinstance(value, dict):
        kind = value.get("$type") or value.get("__type__")
        if kind == "bytes":
            data = value.get("data", "")
            return base64.b64decode(data)
        if kind == "path":
            return Path(str(value.get("value", ""))).expanduser()
        if kind == "tuple":
            return tuple(decode_arg(item) for item in value.get("items", []))
        if kind == "set":
            return set(decode_arg(item) for item in value.get("items", []))
        if kind == "none":
            return None
        return {key: decode_arg(item) for key, item in value.items()}
    return value


def _summarize_payload(payload: Any) -> dict[str, Any]:
    text = json.dumps(payload, ensure_ascii=False, default=str)
    if len(text) <= MAX_INLINE_CHARS:
        return {"payload": payload, "truncated": False}
    target_dir = Path(
        os.environ.get("VB_PLUGIN_CACHE_DIR")
        or os.environ.get("VB_PLUGIN_DATA_DIR", ".")
    ) / "results"
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / f"result-{int(time.time() * 1000)}-{os.getpid()}.json"
    target.write_text(text, encoding="utf-8")
    preview = text[:120_000]
    return {
        "payload": {
            "$type": "truncated-result",
            "chars": len(text),
            "path": str(target),
            "preview": preview,
            "hint": "Read the full JSON from path with the read tool if needed.",
        },
        "truncated": True,
    }


# --------------------------------------------------------------------------
# Introspection
# --------------------------------------------------------------------------


def _safe_signature(func: Any) -> str:
    try:
        return str(inspect.signature(func))
    except (TypeError, ValueError):
        return "(...)"


def _describe_callable(name: str, func: Any) -> dict[str, Any]:
    doc = inspect.getdoc(func) or ""
    first = doc.strip().splitlines()[0] if doc.strip() else ""
    params = []
    try:
        signature = inspect.signature(func)
        for parameter in signature.parameters.values():
            if parameter.name == "self":
                continue
            default: Any = None
            has_default = parameter.default is not inspect.Parameter.empty
            if has_default and isinstance(parameter.default, (str, int, float, bool, type(None))):
                default = parameter.default
            params.append(
                {
                    "name": parameter.name,
                    "kind": str(parameter.kind).replace("Parameter.", ""),
                    "required": parameter.default is inspect.Parameter.empty,
                    "default": default,
                    "annotation": ""
                    if parameter.annotation is inspect.Parameter.empty
                    else str(parameter.annotation),
                }
            )
    except (TypeError, ValueError):
        pass
    return {
        "name": name,
        "signature": _safe_signature(func),
        "summary": first,
        "doc": doc[:4000],
        "params": params,
    }


def _public_members(obj: Any, *, limit: int = MAX_DESCRIBE_METHODS) -> tuple[list[dict], list[dict]]:
    methods: list[dict] = []
    properties: list[dict] = []
    for name in dir(obj):
        if name.startswith("_"):
            continue
        try:
            value = inspect.getattr_static(obj, name)
        except Exception:
            continue
        if isinstance(value, property):
            doc = inspect.getdoc(value.fget) or ""
            properties.append(
                {
                    "name": name,
                    "type": "property",
                    "summary": doc.strip().splitlines()[0] if doc.strip() else "",
                }
            )
            continue
        try:
            attr = getattr(obj, name)
        except Exception:
            continue
        if callable(attr):
            methods.append(_describe_callable(name, attr))
            if len(methods) >= limit:
                break
    methods.sort(key=lambda item: item["name"])
    properties.sort(key=lambda item: item["name"])
    return methods, properties


def _describe_object(path: str, obj: Any, depth: int, seen: set[int]) -> dict[str, Any]:
    marker = id(obj)
    methods, properties = _public_members(obj)
    doc = (inspect.getdoc(type(obj)) or "").strip().splitlines()
    node: dict[str, Any] = {
        "path": path,
        "class": type(obj).__name__,
        "module": type(obj).__module__,
        "summary": doc[0] if doc else "",
        "methods": methods,
        "properties": properties,
        "children": {},
    }
    if depth <= 1 or marker in seen:
        return node
    seen.add(marker)
    children: dict[str, Any] = {}
    for name in dir(obj):
        if name.startswith("_"):
            continue
        try:
            value = getattr(obj, name)
        except Exception:
            continue
        if value is None or callable(value) or isinstance(value, (str, bytes, int, float, bool)):
            continue
        child_type = type(value).__module__
        if not child_type.startswith("virtuoso_bridge"):
            continue
        children[name] = {"path": f"{path}.{name}", "class": type(value).__name__}
        if depth > 1:
            children[name]["detail"] = _describe_object(f"{path}.{name}", value, depth - 1, seen)
    node["children"] = children
    seen.discard(marker)
    return node


def _describe_class(cls: type) -> dict[str, Any]:
    methods, properties = _public_members(cls)
    constructors = []
    try:
        constructors.append(_describe_callable("__init__", cls.__init__))
    except Exception:
        pass
    doc = (inspect.getdoc(cls) or "").strip().splitlines()
    return {
        "class": cls.__name__,
        "module": cls.__module__,
        "summary": doc[0] if doc else "",
        "constructor": constructors[0] if constructors else None,
        "methods": [item for item in methods if item["name"] not in ("__init__",)],
        "properties": properties,
    }


# --------------------------------------------------------------------------
# Runtime
# --------------------------------------------------------------------------


def _load_line(setup_path: Any) -> str | None:
    path = str(setup_path or "").strip()
    if not path:
        return None
    try:
        from virtuoso_bridge.virtuoso.ops import escape_skill_string

        return 'load("%s")' % escape_skill_string(path)
    except Exception:  # noqa: BLE001 - message formatting must not fail connect
        escaped = path.replace("\\", "\\\\").replace('"', '\\"')
        return 'load("%s")' % escaped


class RuntimeErrorInfo(Exception):
    pass


def _ciw_report_enabled(params: Mapping[str, Any] | None = None) -> bool:
    """Whether CIW capture runs for this request.

    ``VB_CIW_REPORT=0`` is the plugin-wide kill switch (the ``ciwReport``
    setting); a single request may additionally opt out with
    ``params["ciw"] = false``.
    """
    flag = os.environ.get("VB_CIW_REPORT", "").strip().lower()
    if flag in ("0", "false", "no", "off"):
        return False
    if params is None:
        return True
    value = params.get("ciw", True)
    if isinstance(value, str):
        return value.strip().lower() not in ("", "0", "false", "no", "off")
    return bool(value)


# Result text that means the SKILL lane itself failed. Capturing again would
# wait on a blocked/poisoned CIW (up to the capture timeout) and only add
# noise to the answer, so such calls skip the capture.
_CIW_SKIP_MARKERS = (
    "BusyError",
    "poisoned",
    "Socket timeout",
    "SKILL execution timeout",
    "Empty response from daemon",
)


# A failing call waits this long before reading the log: the CIW text of a
# failure is what the agent needs in the same answer, and a call that failed is
# not on a latency budget.
_CIW_FAILURE_SETTLE = 0.6


def _ciw_result_failed(result: Mapping[str, Any]) -> bool:
    """True when the called method reported an error rather than a value."""
    value = result.get("result")
    if not isinstance(value, Mapping):
        return False
    status = str(value.get("status") or "").lower()
    if status in ("error", "failure", "partial"):
        return True
    errors = value.get("errors")
    return isinstance(errors, list) and bool(errors)


def _ciw_lane_blocked(payload: Any) -> bool:
    """True when this result shows a lane-level failure; skip capturing."""
    try:
        text = json.dumps(jsonable(payload), ensure_ascii=False)
    except Exception:  # noqa: BLE001 - fall back to a plain repr
        text = repr(payload)
    lowered = text.lower()
    return any(marker.lower() in lowered for marker in _CIW_SKIP_MARKERS)


def _x11_rejected_path(detail: str, fallback: str) -> str:
    """The directory the private-dir prelude rejected, taken from its stderr."""
    lines = [line.strip() for line in detail.splitlines() if line.strip()]
    if lines:
        _message, separator, tail = lines[-1].rpartition(": ")
        if separator and tail.startswith("/"):
            return tail
    return fallback


def _x11_access_remedy(code: Any, detail: str, path: str) -> str:
    """One actionable sentence for a rejected X11 helper directory.

    The remote prelude classifies the failure in its stderr; the remedy keeps
    the operator to a single-level fix and never suggests a recursive chmod.
    """
    lowered = detail.lower()
    if "symlink" in lowered:
        return (
            "It is a symlink and was not followed; remove or rename that one "
            "entry on the server, then reconnect"
        )
    if "wrong owner" in lowered:
        return (
            "It belongs to a different account; ask that account to remove it, "
            "or configure another remote scratch root, then reconnect"
        )
    if "after chmod" in lowered or "not private" in lowered:
        return (
            "Its mode could not be kept at 0700; run "
            f"`chmod 700 {shlex.quote(path)}` for that one directory on the "
            "server (never `chmod -R`), then reconnect"
        )
    if "unsafe remote" in lowered:
        return (
            "It is a symlink or not a real directory; remove or rename that "
            "one entry on the server, then reconnect"
        )
    if code == 74:
        return (
            "The remote stat could not read its owner and mode; check the "
            "account's access to that path, then reconnect"
        )
    return (
        "Check that it exists, is owned by the SSH login user and is mode "
        "0700, then reconnect"
    )


class BridgeRuntime:
    def __init__(self, *, profile: str | None, local: bool, timeout: int) -> None:
        self.profile = profile
        self.local = local
        self.timeout = timeout
        self.log_to_ciw = False
        self.client: Any = None
        self.tunnel: Any = None
        self.spectre: Any = None
        self.connect_error: str | None = None
        self.connect_started = 0.0
        self.connect_finished = 0.0
        self.daemon_probe: dict[str, Any] | None = None
        self.scratch_info: dict[str, Any] | None = None
        self.scratch_root: str = ""
        self.scratch_configured: str = ""
        self.attach_info: dict[str, Any] | None = None
        self.isolation_error: str | None = None
        self.lock = threading.RLock()
        self.started_at = time.time()
        self.last_activity = time.time()
        self.shutting_down = False
        self._imported_at = None
        self._version = None
        # One CIW capture object per connection (its discovery round trips are
        # per client); both are dropped when the connection goes away.
        self._ciw_capture: Any = None
        self._ciw_capture_client: Any = None
        self._isolate_env()

    def _isolate_env(self) -> None:
        """Keep the user's ~/.virtuoso-bridge/.env from overriding this connection.

        The Python client calls ``load_vb_env()`` with ``override=True`` while
        constructing transports.  The plugin supplies the selected connection
        through ``VB_*_<profile>`` variables, so the ambient ``.env`` must not
        replace them; an empty runtime env file makes that load a no-op.

        ``isolate_runtime_env`` also installs the plugin-owned tunnel shim, so
        this must run before the first ``SSHClient.from_env``/``ensure_tunnel``.
        A failure is reported later by :meth:`status` instead of being silent:
        a helper that could not adopt the Host's tunnel must never quietly
        start its own ``ssh.exe``.
        """
        try:
            from vb_plugin_env import isolate_runtime_env

            isolate_runtime_env()
        except Exception as exc:  # noqa: BLE001 - reported by status()/connect()
            # The import itself is reported later by package_info().
            self.isolation_error = f"{type(exc).__name__}: {exc}"

    def _resolve_scratch_root(self, ssh: Any) -> None:
        """Resolve the configured root without creating anything.

        Deployment (and only deployment) may create it; a start that attaches
        to a healthy running daemon must not depend on the scratch root at all.
        """
        from vb_plugin_env import resolve_scratch_root

        self.scratch_configured = os.environ.get("VB_REMOTE_SCRATCH_ROOT", "").strip()
        self.scratch_root = resolve_scratch_root(ssh, self.profile)

    def _prepare_scratch_root(self, ssh: Any) -> None:
        from vb_plugin_env import prepare_scratch_root

        self.scratch_info = prepare_scratch_root(ssh, self.profile)

    def _try_attach_existing(self, ssh: Any, timeout: int) -> dict[str, Any] | None:
        """Reuse a signed daemon that answers the configured port.

        Deployment is a fallback, not a precondition: a fixed legacy connection
        whose scratch root is missing must still attach to the running daemon.
        Automatic-session connections are skipped here because their selection
        publication happens in ``warm()``.
        """
        if self.local or getattr(ssh, "_discover_instances", False):
            self.attach_info = {"attached": False, "reason": "local or automatic session"}
            return None
        try:
            ssh.ensure_tunnel()
        except Exception as exc:  # noqa: BLE001 - fall back to deploy diagnostics
            self.attach_info = {"attached": False, "error": f"{type(exc).__name__}: {exc}"}
            return None
        token = None
        token_error = None
        try:
            token = ssh.read_daemon_token()
        except Exception as exc:  # noqa: BLE001
            token_error = f"{type(exc).__name__}: {exc}"
        from vb_daemon_probe import auth_is_off, probe_tunnel_daemon

        probe = probe_tunnel_daemon(getattr(ssh, "port", 0), token, timeout)
        if token_error:
            probe["tokenError"] = token_error
        self.daemon_probe = probe
        state = probe.get("state")
        authenticated = bool(probe.get("signed")) or auth_is_off(probe.get("auth"))
        if state != "ready" or not authenticated:
            self.attach_info = {
                "attached": False,
                "probe": probe,
                "reason": (
                    f"daemon state {state!r} is not a signed/ready endpoint"
                    if state == "ready"
                    else f"no attachable daemon ({state})"
                ),
            }
            return None
        # Skip deployment but let warm() create the token/persistent shell,
        # reuse this tunnel and persist connection state.
        ssh._remote_setup_done = True
        try:
            saved = ssh.read_state() or {}
        except Exception:  # noqa: BLE001
            saved = {}
        setup_path = saved.get("setup_path") or getattr(ssh, "_remote_virtuoso_setup_path", None)
        if setup_path:
            ssh._remote_virtuoso_setup_path = setup_path
        self.attach_info = {
            "attached": True,
            "port": getattr(ssh, "remote_port", None),
            "probe": probe,
            "setupPath": setup_path,
            "message": "reused an already running bridge daemon; deployment was skipped",
        }
        log(
            "reusing an already running bridge daemon on remote port "
            f"{getattr(ssh, 'remote_port', '?')}; deployment skipped"
        )
        return probe

    def _prepare_dialog_helper(self, ssh: Any) -> None:
        """Predeploy/verify the existing X11 dialog helper for this runtime.

        The helper file and its path are owned by virtuoso_bridge.virtuoso.x11,
        but every directory above it is created or verified through the bridge
        private-directory prelude.  A bare ``mkdir -p`` would leave
        ``virtuoso_bridge_<user>/`` at the ambient umask (0755 on most hosts),
        and the next automatic instance discovery would then reject the
        registry root.  The prelude starts just below the resolved scratch root
        and never touches that root itself (``/tmp`` is shared).

        An existing directory tree is verified even on a cache hit.  A reject
        (symlink, wrong owner, or a failed mode check) stops the predeployment
        before any upload; there is no unverified upload fallback.  The whole
        step stays optional: failures are logged and never fail the runtime, and
        an explicit dismiss call still surfaces them.  A pre-existing 0755
        registry directory blocks discovery before this sidecar starts, so an
        operator repairs that one level with ``chmod 700`` on the host; nothing
        here recursively rewrites permissions or lets read-only discovery mutate
        the remote disk.
        """
        runner = getattr(ssh, "gui_runner", None) or getattr(ssh, "ssh_runner", None)
        user = getattr(runner, "user", None) or getattr(ssh, "remote_user", None)
        if runner is None or not user:
            return
        try:
            from virtuoso_bridge.transport.remote_paths import (
                default_virtuoso_bridge_dir,
                private_dir_shell_prelude,
                private_dirs_below,
                remote_scratch_root,
                resolve_client_id,
            )
            from virtuoso_bridge.virtuoso import x11

            remote_dir = default_virtuoso_bridge_dir(
                user, "x11", resolve_client_id(self.profile)
            )
            remote_path = f"{remote_dir}/x11_dismiss_dialog.py"
            root = (remote_scratch_root() or self.scratch_root or "/tmp").rstrip("/") or "/"

            def helper_exists() -> bool:
                check = runner.run_command(f"test -s {shlex.quote(remote_path)}")
                return getattr(check, "returncode", 1) == 0

            def ensure_private_dirs() -> None:
                # One probe per level, outermost first: this includes the
                # registry level ``virtuoso_bridge_<user>/`` that discovery
                # validates, not only the leaf ``x11/`` directory.
                dirs = private_dirs_below(root, remote_dir)
                prelude = private_dir_shell_prelude("x11")
                body = " && ".join(
                    f"vb_ensure_dir {shlex.quote(path)}" for path in dirs
                )
                result = runner.run_command(prelude + body)
                if getattr(result, "returncode", 1) == 0:
                    return
                code = getattr(result, "returncode", "?")
                detail = str(getattr(result, "stderr", "") or "").strip()
                level = _x11_rejected_path(detail, remote_dir)
                remedy = _x11_access_remedy(code, detail, level)
                reason = detail or "no diagnostic from the remote host"
                raise RuntimeError(
                    f"X11 helper directory rejected at {level} (exit {code}) "
                    f"while preparing {remote_dir}: {reason}. {remedy}; "
                    "no helper was uploaded"
                )

            # Verify the parent chain before the cache hit: a helper that is
            # already deployed must not keep an unsafe (0755) registry level.
            ensure_private_dirs()
            if helper_exists():
                return

            last_error = "the upload did not produce a non-empty helper"
            for _attempt in (1, 2):
                # The first upload and the retry share this one safe path; a
                # failure never falls back to an unverified mkdir/upload.
                ensure_private_dirs()
                try:
                    uploaded = runner.upload(x11._HELPER_SCRIPT, remote_path)
                except Exception as error:  # noqa: BLE001 - one retry, then report
                    last_error = f"{type(error).__name__}: {error}"
                    continue
                if getattr(uploaded, "returncode", 0) != 0:
                    detail = str(getattr(uploaded, "stderr", "") or "").strip()
                    code = getattr(uploaded, "returncode", "?")
                    last_error = detail or f"upload exited {code}"
                    continue
                if helper_exists():
                    log(f"X11 dialog helper ready at {remote_path}")
                    return
                last_error = f"the helper is missing after upload at {remote_path}"
            raise RuntimeError(
                f"X11 dialog helper predeployment failed at {remote_path}: {last_error}"
            )
        except Exception as error:
            log(f"X11 dialog helper predeployment skipped: {error}", "warn")

    # -- import / status ----------------------------------------------------

    def package_info(self) -> dict[str, Any]:
        if self._imported_at is None:
            started = time.monotonic()
            import virtuoso_bridge as vb

            self._imported_at = time.monotonic() - started
            self._version = getattr(vb, "__version__", "unknown")
            self._package_file = getattr(vb, "__file__", "")
            self._python = sys.version.split()[0]
        return {
            "version": self._version,
            "python": self._python,
            "packageFile": getattr(self, "_package_file", ""),
            "importSeconds": self._imported_at,
        }

    def _state_file(self) -> Path:
        from virtuoso_bridge.transport.tunnel import state_dir

        suffix = f"_{self.profile}" if self.profile else ""
        candidates = sorted(state_dir().glob(f"state{suffix}*.json"))
        return candidates[-1] if candidates else state_dir() / f"state{suffix}.json"

    def plugin_tunnel_status(self) -> dict[str, Any] | None:
        """Plugin-owned tunnel state for the runtime panel.

        ``tunnelAlive`` on the client comes from upstream ``is_tunnel_alive``,
        which after adoption is ``_pid_is_alive(plugin PID)`` — no TCP probe of
        the forwarded port.  ``adopted`` says whether this sidecar's client
        actually adopted the Host's forward.
        """
        try:
            from vb_plugin_env import plugin_tunnel_report

            report = plugin_tunnel_report()
        except Exception as exc:  # noqa: BLE001 - a status read must never crash
            return {"error": f"{type(exc).__name__}: {exc}"}
        if report is None:
            return None
        adopted = getattr(self.tunnel, "_vb_plugin_tunnel", None) if self.tunnel else None
        if isinstance(adopted, dict):
            report["adopted"] = bool(adopted.get("adopted"))
            report["adoptedLocalPort"] = adopted.get("localPort")
            report["adoptedRemotePort"] = adopted.get("remotePort")
            if adopted.get("remotePortMismatch"):
                report["remotePortMismatch"] = True
        if self.client is not None:
            report["tunnelAlive"] = getattr(self.client, "is_tunnel_alive", None)
        return report

    def read_state(self) -> dict[str, Any]:
        try:
            path = self._state_file()
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def inspect_dialogs(self, params: dict[str, Any]) -> dict[str, Any]:
        """Read-only X11 observation used when the daemon is not answering."""
        if self.client is None:
            return {"ok": False, "error": "the bridge is not connected"}
        try:
            pid = params.get("pid") or getattr(self.client, "remote_virtuoso_pid", None)
            if not pid:
                pid = self.client.get_virtuoso_pid(timeout=10)
            if not pid:
                return {"ok": False, "error": "the Virtuoso process id is not known"}
            report = self.client.dialogs.inspect(
                pid=int(pid),
                timeout=min(20.0, max(2.0, float(params.get("timeout") or 12))),
            )
            data = report.model_dump() if hasattr(report, "model_dump") else report
            return {"ok": True, **(data if isinstance(data, dict) else {})}
        except Exception as error:  # noqa: BLE001 - expose as status, not a crash
            return {"ok": False, "error": f"{type(error).__name__}: {error}"}

    def working_dir(self) -> dict[str, Any]:
        if self.client is None:
            return {"ok": False, "error": "the bridge is not connected"}
        try:
            result = self.client.execute_skill("getWorkingDir()", timeout=10)
            value = getattr(result, "output", None)
            if value is None and isinstance(result, dict):
                value = result.get("output")
            text = str(value).strip()
            if len(text) >= 2 and text[0] == text[-1] and text[0] in {'"', "'"}:
                text = text[1:-1]
            return {"ok": True, "workDir": text}
        except Exception as error:  # noqa: BLE001
            return {"ok": False, "error": f"{type(error).__name__}: {error}"}

    def status(self) -> dict[str, Any]:
        info = self.package_info()
        state = self.read_state()
        result: dict[str, Any] = {
            "pid": os.getpid(),
            "profile": self.profile,
            "local": self.local,
            "startedAt": self.started_at,
            "lastActivity": self.last_activity,
            "connected": self.client is not None,
            "connectError": self.connect_error,
            "daemonProbe": self.daemon_probe,
            "scratch": self.scratch_info,
            "scratchRoot": self.scratch_root,
            "scratchConfigured": self.scratch_configured,
            "attach": self.attach_info,
            "pluginTunnel": self.plugin_tunnel_status(),
            "isolationError": self.isolation_error,
            "connectMs": round((self.connect_finished - self.connect_started) * 1000)
            if self.connect_finished
            else None,
            "package": info,
            "state": {
                key: state.get(key)
                for key in (
                    "mode",
                    "port",
                    "remote_port",
                    "tunnel_pid",
                    "setup_path",
                    "identity_path",
                    "daemon_host",
                    "gui_host",
                    "spectre_host",
                    "remote_user",
                    "started_at",
                    "instance_record",
                    "remote_work_dir",
                    "scratch_root",
                )
            },
            "instances": {
                "autoSessions": bool(getattr(self.tunnel, "_discover_instances", False)) if self.tunnel else None,
                "selected": getattr(self.tunnel, "instance_record", None) if self.tunnel else None,
                "expectedWorkDir": getattr(self.tunnel, "expected_work_dir", "") if self.tunnel else "",
                "setupPath": getattr(self.tunnel, "setup_path", None) if self.tunnel else None,
                "compatibility": getattr(self.tunnel, "daemon_compatibility", None) if self.tunnel else None,
            },
            "stderrTail": _STDERR_TAIL[-40:],
        }
        if self.client is not None:
            result["client"] = {
                "host": getattr(self.client, "host", None),
                "port": getattr(self.client, "port", None),
                "remoteHost": getattr(self.client, "remote_host", None),
                "isRemote": getattr(self.client, "is_remote", None),
                "tunnelAlive": getattr(self.client, "is_tunnel_alive", None),
                "instanceRecord": getattr(self.tunnel, "instance_record", None) if self.tunnel else None,
                "daemonCaps": getattr(self.client, "_daemon_caps", None),
            }
            # A health probe executes SKILL.  Never interleave it with an
            # in-flight API call on the same socket.
            if self.lock.acquire(blocking=False):
                try:
                    result["daemon"] = self.client.verify_tunnel(timeout=5)
                except Exception as exc:  # pragma: no cover - live hardware only
                    result["daemon"] = {"error": str(exc)}
                finally:
                    self.lock.release()
            else:
                result["daemon"] = {"busy": True, "summary": "another bridge call is in progress"}
        return result

    # -- connect ------------------------------------------------------------

    def _probe_tunnel_daemon(self, ssh: Any, timeout: float) -> dict[str, Any]:
        """Classify what answers the capability handshake behind the tunnel.

        See :func:`vb_daemon_probe.probe_tunnel_daemon`; this wrapper reads the
        saved daemon token (read-only) and records a token error instead of
        crashing the connect attempt.
        """
        from vb_daemon_probe import probe_tunnel_daemon

        token: str | None = None
        token_error: str | None = None
        try:
            token = ssh.read_daemon_token()
        except Exception as exc:  # noqa: BLE001 - probe must never crash connect
            token_error = f"{type(exc).__name__}: {exc}"
        probe = probe_tunnel_daemon(getattr(ssh, "port", 0), token, timeout)
        if token_error:
            probe["tokenError"] = token_error
        return probe

    def _degraded_client(self, ssh: Any, timeout: int) -> Any:
        """A client for a tunnel with no bridge daemon yet.

        No identity guard runs here because nothing answered the capability
        handshake: the only reachable state is "the CIW setup was not loaded".
        The daemon token is still attached, so once a current setup is loaded
        the normal signed handshake authenticates every real call; a foreign
        listener cannot produce it.
        """
        from virtuoso_bridge import VirtuosoClient

        token = None
        try:
            token = getattr(ssh, "_daemon_token", None) or ssh.read_daemon_token()
        except Exception:
            token = None
        return VirtuosoClient(
            host="127.0.0.1",
            port=ssh.port,
            timeout=max(30, timeout),
            tunnel=ssh,
            log_to_ciw=self.log_to_ciw,
            daemon_token=token,
        )

    def instances(self, params: dict[str, Any]) -> dict[str, Any]:
        """List daemon instances without selecting, provisioning or connecting."""
        from virtuoso_bridge.transport.tunnel import SSHClient

        selected_port = params.get("instancePort")
        try:
            selected_port = int(selected_port) if selected_port not in (None, "") else None
        except (TypeError, ValueError):
            selected_port = None
        owned = self.tunnel is None
        ssh = self.tunnel or SSHClient.from_env(
            keep_remote_files=True,
            profile=self.profile,
            selected_port=selected_port,
        )
        try:
            rows = ssh.list_instances(timeout=self.timeout)
            return {
                "autoSessions": bool(getattr(ssh, "_discover_instances", False)),
                "instances": rows,
                "selected": getattr(ssh, "instance_record", None),
                "expectedWorkDir": getattr(ssh, "expected_work_dir", ""),
                "setupPath": getattr(ssh, "setup_path", None),
                "compatibility": getattr(ssh, "daemon_compatibility", None),
            }
        finally:
            if owned:
                try:
                    ssh.close()
                except Exception:
                    pass

    def connect(self, params: dict[str, Any]) -> dict[str, Any]:
        if self.client is not None:
            return self.status()
        timeout = int(params.get("timeoutSec") or self.timeout or 120)
        token = params.get("daemonToken") or None
        selected_port = params.get("instancePort")
        try:
            selected_port = int(selected_port) if selected_port not in (None, "") else None
        except (TypeError, ValueError):
            selected_port = None
        if selected_port is not None and not 1 <= selected_port <= 65535:
            selected_port = None
        self.log_to_ciw = bool(params.get("logToCiw", False))
        self.connect_started = time.time()
        self.connect_error = None
        with self.lock:
            try:
                from vb_plugin_env import PLUGIN_TUNNEL_PATCH_MARKER, plugin_tunnel_config
                from virtuoso_bridge import VirtuosoClient
                from virtuoso_bridge.transport.tunnel import SSHClient

                if (
                    plugin_tunnel_config() is not None
                    and getattr(SSHClient, "_vb_plugin_tunnel_marker", None)
                    != PLUGIN_TUNNEL_PATCH_MARKER
                ):
                    # Without the shim every from_env/warm would be free to start
                    # a second, Python-owned ssh.exe behind the Host's tunnel.
                    raise RuntimeError(
                        "the plugin-owned SSH tunnel shim is not installed "
                        f"({self.isolation_error or 'isolate_runtime_env did not patch SSHClient'}); "
                        "restart the runtime"
                    )
                ssh = SSHClient.from_env(
                    keep_remote_files=True,
                    profile=self.profile,
                    selected_port=selected_port,
                )
                self._resolve_scratch_root(ssh)
                self.tunnel = ssh
                # Probe before deployment: an existing signed daemon on the
                # configured port must be attachable even when the configured
                # scratch root is missing or needs repair.
                attached = self._try_attach_existing(ssh, timeout)
                if attached is None:
                    self._prepare_scratch_root(ssh)
                ssh.warm(timeout=timeout)
                self._prepare_dialog_helper(ssh)
                if self.local:
                    client = VirtuosoClient.local(
                        host="127.0.0.1",
                        port=ssh.port,
                        timeout=max(30, timeout),
                    )
                else:
                    probe = self._probe_tunnel_daemon(ssh, timeout)
                    if probe.get("state") == "no-listener":
                        # The local forward was started just now; give the
                        # remote side one more chance before concluding that
                        # the CIW setup was never loaded.
                        time.sleep(0.5)
                        probe = self._probe_tunnel_daemon(ssh, timeout)
                    self.daemon_probe = probe
                    state = probe.get("state")
                    setup_path = getattr(ssh, "setup_path", None)
                    if not setup_path:
                        try:
                            setup_path = (ssh.read_state() or {}).get("setup_path")
                        except Exception:  # noqa: BLE001
                            setup_path = None
                    load_line = _load_line(setup_path)
                    if state == "no-listener":
                        # Nothing answers the bridge handshake behind the
                        # tunnel: the CIW has not loaded the prepared setup.
                        # Keep a client so the health loop can adopt the daemon
                        # once the user loads it; no identity guard is needed
                        # because there is no listener to guard against.
                        log(
                            "no bridge daemon answered behind the tunnel at "
                            f"127.0.0.1:{ssh.port} (remote {ssh.remote_host}:{getattr(ssh, 'remote_port', '?')}); "
                            "waiting for the CIW setup to be loaded"
                        )
                        client = self._degraded_client(ssh, timeout)
                    elif state == "legacy":
                        raise RuntimeError(
                            "The bridge daemon behind the tunnel is an older build that does not answer "
                            "this client's capability handshake "
                            f"({probe.get('message') or 'no signed capabilities'}). "
                            "Deploy the current setup and load it in the intended idle CIW"
                            + (f": {load_line}" if load_line else "")
                            + ". A plain restart or reconnect does not deploy files or reload the setup."
                        )
                    elif state == "auth":
                        raise RuntimeError(
                            "Bridge daemon authentication failed: "
                            f"{probe.get('message') or 'the daemon refused this client token'}. "
                            "The daemon may belong to another account, or its bridge token was rotated; "
                            "deploy the current setup and load it in the intended idle CIW"
                            + (f" ({load_line})" if load_line else "")
                        )
                    else:
                        client = VirtuosoClient.from_tunnel(ssh, timeout=max(30, timeout))
                client.log_to_ciw = self.log_to_ciw
                if token:
                    client.daemon_token = token
                    try:
                        ssh._daemon_token = token  # type: ignore[attr-defined]
                    except Exception:
                        pass
                self.client = client
                # A new client may reach a different Virtuoso pid; a stale
                # log cursor must not be inherited by it.
                self._ciw_capture = None
                self._ciw_capture_client = None
                self.connect_finished = time.time()
                self.last_activity = time.time()
                try:
                    self.spectre = None
                except Exception:
                    self.spectre = None
                return self.status()
            except Exception as exc:
                self.connect_finished = time.time()
                self.connect_error = f"{type(exc).__name__}: {exc}"
                hint = getattr(exc, "hint", "")
                if hint:
                    self.connect_error += f"\nHint: {hint}"
                raise

    def disconnect(self, params: dict[str, Any]) -> dict[str, Any]:
        stop_tunnel = bool(params.get("stopTunnel", True))
        with self.lock:
            errors: list[str] = []
            if self.client is not None:
                try:
                    self.client.close()
                except Exception as exc:
                    errors.append(f"client.close: {exc}")
                self.client = None
            self._ciw_capture = None
            self._ciw_capture_client = None
            if stop_tunnel and self.tunnel is not None:
                try:
                    self.tunnel.stop()
                except Exception as exc:
                    errors.append(f"tunnel.stop: {exc}")
            elif self.tunnel is not None:
                try:
                    self.tunnel.close()
                except Exception:
                    pass
            self.tunnel = None
            self.spectre = None
        return {"stoppedAt": time.time(), "errors": errors}

    # -- introspection ------------------------------------------------------

    def targets(self) -> dict[str, Any]:
        targets: dict[str, Any] = {}
        if self.client is not None:
            targets["client"] = self.client
            for name in (
                "layout",
                "library",
                "schematic",
                "symbol",
                "maestro",
                "sos",
                "dialogs",
                "requests",
            ):
                child = getattr(self.client, name, None)
                if child is not None:
                    targets[f"client.{name}"] = child
            try:
                from virtuoso_bridge.spectre.runner import SpectreSimulator

                if self.spectre is None:
                    self.spectre = SpectreSimulator.from_env(profile=self.profile)
                targets["spectre"] = self.spectre
            except Exception as exc:
                targets["spectre"] = {"$error": f"{type(exc).__name__}: {exc}"}
        return targets

    def describe(self, params: dict[str, Any]) -> dict[str, Any]:
        target = params.get("target")
        depth = max(1, min(int(params.get("depth") or 2), MAX_DESCRIBE_DEPTH))
        if target:
            obj = self.resolve(target)
            if inspect.isclass(obj):
                return {"class": _describe_class(obj)}
            return {"object": _describe_object(target, obj, depth, set())}
        targets = {}
        for path, obj in self.targets().items():
            if isinstance(obj, dict) and "$error" in obj:
                targets[path] = obj
            else:
                targets[path] = _describe_object(path, obj, depth, set())
        classes = {}
        try:
            import virtuoso_bridge as vb

            for name in (
                "VirtuosoClient",
                "SSHClient",
                "SpectreSimulator",
                "SpectrePool",
                "SanitizingClient",
            ):
                cls = getattr(vb, name, None)
                if cls is not None:
                    classes[name] = _describe_class(cls)
        except Exception:
            pass
        return {
            "targets": targets,
            "classes": classes,
            "hint": (
                "Call with target='client.schematic' etc. Paths may be dotted; "
                "target='class:VirtuosoClient' describes a class."
            ),
        }

    def resolve(self, target: str) -> Any:
        if target.startswith("class:"):
            import virtuoso_bridge as vb

            name = target.split(":", 1)[1]
            cls = getattr(vb, name, None)
            if cls is None:
                raise RuntimeErrorInfo(f"unknown class {name!r}")
            return cls
        if target == "module":
            import virtuoso_bridge as vb

            return vb
        if target.startswith("module:"):
            import importlib

            module_name = target.split(":", 1)[1]
            return importlib.import_module(module_name)
        parts = target.split(".")
        if parts[0] == "client":
            if self.client is None:
                raise RuntimeErrorInfo("runtime is not connected; start it first")
            obj: Any = self.client
        elif parts[0] == "spectre":
            targets = self.targets()
            obj = targets.get("spectre")
            if not isinstance(obj, object) or obj is None:
                raise RuntimeErrorInfo("spectre simulator is unavailable")
            if isinstance(obj, dict) and "$error" in obj:
                raise RuntimeErrorInfo(obj["$error"])
        else:
            import virtuoso_bridge as vb

            obj = vb
        for part in parts[1:]:
            if not hasattr(obj, part):
                raise RuntimeErrorInfo(f"{target!r} has no member {part!r}")
            obj = getattr(obj, part)
        return obj

    # -- CIW diagnostics ----------------------------------------------------

    def ciw_capture(self) -> Any:
        """The one capture object for the current connection, or ``None``.

        Discovery (pid + CIW log path + EOF) costs one-time SKILL round trips,
        so the object is reused across calls and replaced when the client
        changes. Creating it must never fail a call.
        """
        client = self.client
        if client is None:
            return None
        capture = self._ciw_capture
        if capture is not None and self._ciw_capture_client is client:
            return capture
        self._ciw_capture_client = client
        try:
            from vb_ciw import CiwCapture

            capture = CiwCapture(client)
            # Start at the current end of the transcript: a fresh runtime must
            # not report CIW text that predates it as if this call produced it.
            capture.begin()
        except Exception:  # noqa: BLE001 - capture is best effort
            capture = None
        self._ciw_capture = capture
        return capture

    def ciw_payload(self, settle: float | None = None) -> dict[str, Any] | None:
        """Capture the CIW transcript delta; None when nothing to report."""
        try:
            capture = self.ciw_capture()
            if capture is None:
                return None
            return capture.capture(settle)
        except Exception:  # noqa: BLE001 - diagnostics must never fail a call
            return None

    def ciw(self, params: dict[str, Any]) -> dict[str, Any]:
        """Capture the CIW transcript delta on demand (diagnostics/tests)."""
        return {"ciw": self.ciw_payload()}

    def _attach_ciw(self, result: dict[str, Any], params: Mapping[str, Any]) -> dict[str, Any]:
        """Attach the CIW payload to a call result when capture is enabled.

        A capture failure or an empty delta leaves the result untouched; the
        payload is CIW output, never proof of what the call itself did.
        """
        if not _ciw_report_enabled(params) or _ciw_lane_blocked(result):
            return result
        payload = self.ciw_payload(_CIW_FAILURE_SETTLE if _ciw_result_failed(result) else None)
        if payload:
            result["ciw"] = payload
        return result

    # -- calls --------------------------------------------------------------

    def call(self, params: dict[str, Any]) -> dict[str, Any]:
        target = str(params.get("target") or "client")
        method = params.get("method")
        args = decode_arg(params.get("args") or [])
        kwargs = decode_arg(params.get("kwargs") or {})
        timeout = params.get("timeoutSec")
        if not method:
            # Resolving a target runs nothing in the CIW, so no capture.
            expr = target
            obj = self.resolve(expr)
            return {"result": jsonable(obj)}
        if str(method) in ("new", "construct", "__new__") and target.startswith("class:"):
            cls = self.resolve(target)
            started = time.monotonic()
            value = cls(*args, **kwargs)
            elapsed = time.monotonic() - started
            payload = _summarize_payload(jsonable(value))
            return self._attach_ciw(
                {
                    "target": target,
                    "method": "new",
                    "elapsedSeconds": round(elapsed, 3),
                    "truncated": payload["truncated"],
                    "result": payload["payload"],
                },
                params,
            )
        with self.lock:
            obj = self.resolve(target)
            func = getattr(obj, str(method), None)
            if func is None or not callable(func):
                raise RuntimeErrorInfo(f"{target}.{method} is not callable")
            self.last_activity = time.time()
            if timeout and "timeout" in _safe_parameter_names(func):
                kwargs.setdefault("timeout", int(timeout))
            started = time.monotonic()
            value = func(*args, **kwargs)
            elapsed = time.monotonic() - started
            payload = _summarize_payload(jsonable(value))
            result = {
                "target": target,
                "method": method,
                "elapsedSeconds": round(elapsed, 3),
                "truncated": payload["truncated"],
                "result": payload["payload"],
            }
        # Capture outside ``self.lock``: the CIW read costs a couple of extra
        # SKILL round trips and must not serialise another call behind it.
        return self._attach_ciw(result, params)


def _safe_parameter_names(func: Any) -> set[str]:
    try:
        return set(inspect.signature(func).parameters)
    except (TypeError, ValueError):
        return set()


# --------------------------------------------------------------------------
# Protocol loop
# --------------------------------------------------------------------------

_STDERR_TAIL: list[str] = []


def log(message: str, level: str = "info") -> None:
    line = f"{time.strftime('%H:%M:%S')} [{level}] {message}"
    _STDERR_TAIL.append(line)
    if len(_STDERR_TAIL) > 200:
        del _STDERR_TAIL[:100]
    print(line, file=sys.stderr, flush=True)
    emit({"event": "log", "level": level, "message": message, "time": time.time()})


def emit(payload: dict[str, Any]) -> None:
    line = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8", "replace")
    with _WRITE_LOCK:
        try:
            if _PROTOCOL_FD is not None:
                os.write(_PROTOCOL_FD, line)
            else:
                sys.stdout.write(line.decode("utf-8"))
                sys.stdout.flush()
        except Exception:
            pass


def respond(request_id: Any, *, ok: bool, result: Any = None, error: dict | None = None) -> None:
    payload: dict[str, Any] = {"id": request_id, "ok": ok}
    if ok:
        payload["result"] = result
    else:
        payload["error"] = error
    emit(payload)


def _error_payload(exc: BaseException) -> dict[str, Any]:
    return {
        "message": f"{type(exc).__name__}: {exc}",
        "kind": type(exc).__name__,
        "traceback": traceback.format_exc()[-8000:],
    }


def _dispatch(runtime: BridgeRuntime, method: str, params: dict[str, Any]) -> Any:
    if method == "ping":
        return {"pong": time.time(), "pid": os.getpid()}
    if method == "status":
        return runtime.status()
    if method == "instances":
        return runtime.instances(params)
    if method == "dialogs":
        return runtime.inspect_dialogs(params)
    if method == "working_dir":
        return runtime.working_dir()
    if method == "connect":
        return runtime.connect(params)
    if method == "disconnect":
        return runtime.disconnect(params)
    if method == "describe":
        return runtime.describe(params)
    if method == "call":
        return runtime.call(params)
    if method == "ciw":
        return runtime.ciw(params)
    if method == "targets":
        return {
            "targets": {
                path: {
                    "class": type(obj).__name__,
                    "module": type(obj).__module__,
                }
                for path, obj in runtime.targets().items()
            }
        }
    if method == "reload":
        return {"reloaded": False, "reason": "restart the runtime to reload code"}
    raise RuntimeErrorInfo(f"unknown sidecar method {method!r}")


def _handle(runtime: BridgeRuntime, request: dict[str, Any]) -> None:
    request_id = request.get("id")
    method = str(request.get("method") or "")
    params = request.get("params") or {}
    if not isinstance(params, dict):
        respond(request_id, ok=False, error={"message": "params must be an object"})
        return
    started = time.monotonic()
    try:
        result = _dispatch(runtime, method, params)
        respond(request_id, ok=True, result=result)
        log(f"{method} ok in {time.monotonic() - started:.2f}s")
    except Exception as exc:
        respond(request_id, ok=False, error=_error_payload(exc))
        log(f"{method} failed: {type(exc).__name__}: {exc}", "error")


def main(argv: list[str] | None = None) -> int:
    global _PROTOCOL_FD
    parser = argparse.ArgumentParser(description="virtuoso-bridge DSH sidecar")
    parser.add_argument("--profile", default=os.environ.get("VB_RUNTIME_PROFILE") or None)
    parser.add_argument("--local", action="store_true", default=os.environ.get("VB_RUNTIME_LOCAL") == "1")
    parser.add_argument("--timeout", type=int, default=int(os.environ.get("VB_RUNTIME_TIMEOUT") or 120))
    args = parser.parse_args(argv)

    try:
        _PROTOCOL_FD = os.dup(1)
        os.dup2(2, 1)
    except OSError:
        _PROTOCOL_FD = None

    runtime = BridgeRuntime(profile=args.profile, local=args.local, timeout=args.timeout)
    try:
        runtime.package_info()
    except Exception as exc:
        respond(None, ok=False, error=_error_payload(exc))
        log(f"import failed: {exc}", "error")
        return 3

    emit(
        {
            "event": "ready",
            "pid": os.getpid(),
            "profile": runtime.profile,
            "local": runtime.local,
            "python": sys.version.split()[0],
            "package": runtime.package_info(),
        }
    )
    log(f"sidecar ready profile={runtime.profile} local={runtime.local}")

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError as exc:
            respond(None, ok=False, error={"message": f"invalid JSON: {exc}"})
            continue
        if not isinstance(request, dict):
            respond(None, ok=False, error={"message": "request must be an object"})
            continue
        if request.get("method") == "shutdown":
            runtime.disconnect(request.get("params") or {})
            respond(request.get("id"), ok=True, result={"shutdown": True})
            log("sidecar shutdown")
            return 0
        thread = threading.Thread(
            target=_handle,
            args=(runtime, request),
            name=f"vb-rpc-{request.get('id')}",
            daemon=True,
        )
        thread.start()
    runtime.disconnect({"stopTunnel": False})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
