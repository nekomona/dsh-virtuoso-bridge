"""Adapt the plugin's Paramiko runners to the shared command transport.

SSHRunner imports ParamikoSessionBackend at construction. Install the adapter
before creating any clients. No change to OpenSSH or to the daemon tunnel.
"""
from __future__ import annotations

import os
import subprocess
import threading
import time

# Keep in sync with the broker's pre-transfer check; leave room for base64.
_MAX_PAYLOAD = 47 * 1024 * 1024
_DOWNLOAD_TOO_LARGE = -10001


def install_broker() -> None:
    # Don't pass the IPC capability to any subprocess (e.g. ssh -G, tar).
    port = os.environ.pop('VB_PLUGIN_BROKER_PORT', None)
    token = os.environ.pop('VB_PLUGIN_BROKER_TOKEN', None)
    if not port or not port.isdecimal() or not 0 < int(port) < 65536 or not token:
        raise RuntimeError('invalid SSH broker configuration')
    port = int(port)
    from vb_broker_ipc import call
    from virtuoso_bridge.transport import paramiko_backend
    from virtuoso_bridge.transport.transfer import discard_stage, install_staged_item

    current = paramiko_backend.ParamikoSessionBackend
    native = getattr(current, '_vb_native_backend', current)

    # Inherit the static helpers: upstream tar code calls the module-global
    # ParamikoSessionBackend._decode even when running on a native instance.
    class BrokerBackend(native):
        _vb_native_backend = native

        def __init__(self, **config):
            self._native_config = config
            self._config = dict(config)
            for field in ('ssh_key_path', 'ssh_config_path'):
                if config.get(field) is not None:
                    self._config[field] = os.fspath(config[field])
            self._local = None
            self._lock = threading.Lock()

        @property
        def max_sessions(self):
            return self._config['max_sessions']

        def _request(self, method, *args, timeout):
            # Do not retry an IPC error: the server may have executed the call.
            try:
                return call(port, token, self._config, method, list(args), {'timeout': timeout})
            except TimeoutError as exc:
                raise subprocess.TimeoutExpired(method, timeout or self._config['connect_timeout']) from exc

        def ensure_connected(self, timeout=None):
            self._request('ensure_connected', timeout=timeout)

        def test_connection(self, timeout=None):
            return self._request('test_connection', timeout=timeout)

        def run_command(self, command, timeout):
            return self._request('run_command', command, timeout=timeout)

        def upload_text(self, plan, payload, *, timeout):
            if len(payload) > _MAX_PAYLOAD:
                return self._streaming().upload_text(plan, payload, timeout=timeout)
            return self._request('upload_text', plan.remote_command, payload, timeout=timeout)

        def download_file(self, plan, *, timeout):
            started = time.monotonic()
            rc, data, err = self._request('download_file', plan.remote_path, timeout=timeout)
            if rc == _DOWNLOAD_TOO_LARGE:
                # Only returned on stat, before the broker starts the transfer.
                remaining = timeout - (time.monotonic() - started)
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(plan.remote_path, timeout)
                return self._streaming().download_file(plan, timeout=remaining)
            if rc:
                return rc, '', err
            plan.local_path.parent.mkdir(parents=True, exist_ok=True)
            plan.stage_path.mkdir(parents=True)
            try:
                plan.staged_item.write_bytes(data)
                install_staged_item(plan.stage_path, plan.staged_item, plan.local_path)
            except OSError as exc:
                discard_stage(plan.stage_path)
                return 1, '', str(exc)
            return 0, '', ''

        def _streaming(self):
            # Unbounded streams stay in the caller. The broker must never run
            # a caller-supplied local command or open a local transfer path.
            with self._lock:
                if self._local is None:
                    self._local = native(**self._native_config)
                return self._local

        def upload_tar(self, plan, *, timeout):
            return self._streaming().upload_tar(plan, timeout=timeout)

        def download_tar(self, plan, *, timeout):
            return self._streaming().download_tar(plan, timeout=timeout)

        def close(self):
            # Only the broker owner may shut down the pooled connection.
            with self._lock:
                if self._local is not None:
                    self._local.close()
                    self._local = None

    paramiko_backend.ParamikoSessionBackend = BrokerBackend
