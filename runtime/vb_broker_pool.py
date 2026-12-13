"""Connection-scoped SSH sessions for the trusted broker, never the daemon tunnel."""
from __future__ import annotations

import math
import os
from pathlib import Path
import random
import shutil
import subprocess
import threading
import time
from types import SimpleNamespace


MAX_TRANSFER = 47 * 1024 * 1024  # base64 payload plus envelope fits the 64 MiB frame


class BrokerConfigError(ValueError):
    """Only fixed diagnostics may cross the broker boundary."""
    messages = {
        'host': 'SSH host outside broker profile',
        'route': 'SSH user, jump host or proxy outside broker profile',
        'identity': 'SSH executable or identity outside broker profile',
        'limits': 'invalid SSH session limits',
    }

    def __init__(self, code):
        self.public_message = self.messages.get(code, 'invalid SSH broker configuration')
        super().__init__(self.public_message)


def _snapshot(env, *, windows):
    # Windows os.environ folds keys, but dict(os.environ) loses that lookup
    # behavior. Fold only keys and the lookup suffix, never SSH identity values.
    if not windows:
        return dict(env)
    snapshot = {key.upper(): value for key, value in env.items()}
    if 'VB_RUNTIME_PROFILE' in snapshot:
        snapshot['VB_RUNTIME_PROFILE'] = snapshot['VB_RUNTIME_PROFILE'].upper()
    return snapshot


def _backend(**config):
    from virtuoso_bridge.transport.paramiko_backend import ParamikoSessionBackend
    return ParamikoSessionBackend(**config)


def _config(env, *, host, user=None, jump_host=None, jump_user=None, ssh_cmd='ssh',
            ssh_key_path=None, ssh_config_path=None, max_sessions=10, proxy_url=None,
            connect_timeout=30):
    """Derive authority from the broker's launch environment, not the request."""
    profile = env.get('VB_RUNTIME_PROFILE')
    suffix = f'_{profile}' if profile else ''

    def setting(name, fallback=False):
        value = env.get(name + suffix, '').strip()
        return value or (env.get(name, '').strip() if fallback else None) or None

    hosts = {setting(f'VB_{role}_HOST') for role in ('REMOTE', 'GUI', 'DEPLOY', 'DAEMON', 'SPECTRE')}
    if not host or host not in hosts or host.startswith('-') or any(c.isspace() for c in host):
        raise BrokerConfigError('host')
    jump = setting('VB_JUMP_HOST')
    if jump and jump.lower().rstrip('.') == host.lower().rstrip('.'):
        jump = None
    if (user != setting('VB_REMOTE_USER') or jump_host != jump or
            jump_user != setting('VB_JUMP_USER') or proxy_url != setting('VB_SSH_PROXY', True)):
        raise BrokerConfigError('route')
    cmd = env.get('VB_SSH_CMD') or shutil.which('ssh') or 'ssh'
    path = env.get('VB_SSH_CONFIG') or None
    if (ssh_cmd not in ('ssh', cmd) or ssh_key_path is not None or
            (Path(ssh_config_path) if ssh_config_path else None) != (Path(path) if path else None)):
        raise BrokerConfigError('identity')
    try:
        limit = int(setting('VB_SSH_MAX_SESSIONS', True) or 10)
        valid_timeout = math.isfinite(connect_timeout) and connect_timeout > 0
    except (TypeError, ValueError, OverflowError):
        raise BrokerConfigError('limits') from None
    if max_sessions != limit or limit < 1 or not valid_timeout:
        raise BrokerConfigError('limits')
    return dict(host=host, user=user, jump_host=jump, jump_user=jump_user,
                ssh_cmd=cmd, ssh_key_path=None, ssh_config_path=Path(path) if path else None,
                max_sessions=limit, proxy_url=proxy_url, connect_timeout=float(connect_timeout))


class _Entry:
    def __init__(self, count):
        self.count = count
        self.init_lock = threading.Lock()
        self.backend = None
        self.active = 0
        self.last_used = self.retry_at = 0.0
        self.streak = 0

    def get(self, factory, config):
        with self.init_lock:
            if self.backend is None:
                backend = factory(**config)
                # The pinned backend's _session_lease already implements a bounded
                # semaphore and calls ensure_connected for *every* channel. Guard
                # that exact call, including reconnects, without replaying any RPC.
                self.original = backend.ensure_connected
                self.timeout = config['connect_timeout']
                backend.ensure_connected = self.connect
                self.backend = backend
            return self.backend

    def connect(self, timeout=None):
        budget = self.timeout if timeout is None else timeout
        end = time.monotonic() + budget
        backend = self.backend
        # Backend uses an RLock; channel execution remains concurrent.
        if not backend._connect_lock.acquire(timeout=max(0, budget)):
            raise subprocess.TimeoutExpired('SSH connect', budget)
        try:
            if backend._transport_is_ready(backend._target_client):
                return
            now = time.monotonic()
            if now < self.retry_at:
                self.count('backoffs')
                raise OSError(f'SSH reconnect deferred for {self.retry_at - now:.1f}s')
            if now >= end:
                raise subprocess.TimeoutExpired('SSH connect', budget)
            self.count('attempts')
            try:
                self.original(end - now)
                for client in (backend._target_client, backend._jump_client):
                    if client is not None:
                        client.get_transport().set_keepalive(30)
            except Exception:
                self.count('failures')
                self.streak = min(self.streak + 1, 7)
                delay = min(300, 5 * 2 ** (self.streak - 1))
                self.retry_at = time.monotonic() + random.uniform(delay / 2, delay)
                backend.close()
                raise
            self.streak = 0
            self.count('connections')
        finally:
            backend._connect_lock.release()


def _download(backend, remote_path, timeout):
    from virtuoso_bridge.transport.paramiko_backend import _Deadline
    deadline = _Deadline.start(timeout)
    try:
        with backend._sftp(deadline, remote_path) as sftp:
            if (sftp.stat(remote_path).st_size or 0) > MAX_TRANSFER:
                # Explicit handoff to the caller's streaming backend before reading.
                return -10001, b'', 'SSH broker download exceeds 47 MiB limit'
            with sftp.open(remote_path, 'rb') as stream:
                data = bytearray()
                while len(data) <= MAX_TRANSFER:
                    stream.settimeout(deadline.remaining(remote_path))
                    chunk = stream.read(min(65536, MAX_TRANSFER + 1 - len(data)))
                    if not chunk:
                        return 0, bytes(data), ''
                    data.extend(chunk)
                return 1, b'', 'SSH broker download exceeded 47 MiB during read'
    except subprocess.TimeoutExpired:
        raise
    except TimeoutError as exc:
        raise subprocess.TimeoutExpired(remote_path, timeout) from exc
    except Exception as exc:
        backend._invalidate_if_transport_failed(exc)
        return 1, b'', str(exc)


def _upload(backend, remote_command, data, timeout):
    if not isinstance(data, bytes) or len(data) > MAX_TRANSFER:
        raise ValueError('invalid SSH broker upload')
    return backend.upload_text(SimpleNamespace(remote_command=remote_command), data, timeout=timeout)


class Pool:
    def __init__(self, *, idle_sec=600, factory=_backend, env=None):
        self._env = _snapshot(os.environ if env is None else env, windows=os.name == 'nt')
        self._factory = factory
        self._idle = idle_sec
        self._lock = threading.Lock()
        self._entries = {}
        self._closed = False
        self._counts = dict(attempts=0, connections=0, failures=0, backoffs=0, calls=0, expired=0)

    def _count(self, name):
        with self._lock:
            self._counts[name] += 1

    def stats(self):
        with self._lock:
            return dict(self._counts, endpoints=len(self._entries),
                        active=sum(e.active for e in self._entries.values()))

    def call(self, config, method, args, kwargs):
        if method == 'stats':
            return self.stats()
        if method not in ('ensure_connected', 'test_connection', 'run_command', 'upload_text', 'download_file'):
            raise ValueError('unsupported SSH broker method')
        params = _config(self._env, **config)
        # One broker per immutable profile generation. All other route and
        # identity fields are pinned; per-call timeouts do not split sessions.
        key = params['host']
        with self._lock:
            if self._closed:
                raise RuntimeError('SSH pool closed')
            if key not in self._entries:
                self._entries[key] = _Entry(self._count)
            entry = self._entries[key]
            entry.active += 1
            self._counts['calls'] += 1
        try:
            backend = entry.get(self._factory, params)
            if method == 'download_file':
                return _download(backend, *args, **kwargs)
            if method == 'upload_text':
                return _upload(backend, *args, **kwargs)
            return getattr(backend, method)(*args, **kwargs)
        finally:
            with self._lock:
                entry.active -= 1
                entry.last_used = time.monotonic()
                dispose = self._entries.get(key) is not entry and not entry.active
            if dispose and entry.backend:
                entry.backend.close()

    def reset(self):
        # Detach the old generation. Its last borrower closes each busy transport.
        self._retire(False, reset=True)

    def _retire(self, closing, reset=False):
        with self._lock:
            self._closed |= closing
            now = time.monotonic()
            retired = []
            for key, entry in list(self._entries.items()):
                if closing or reset or (not entry.active and now >= max(entry.retry_at, entry.last_used + self._idle)):
                    del self._entries[key]
                    if not entry.active and entry.backend:
                        retired.append(entry.backend)
            if reset:
                self._counts = dict.fromkeys(self._counts, 0)
            elif not closing:
                self._counts['expired'] += len(retired)
        for backend in retired:
            backend.close()

    def sweep(self):
        self._retire(False)

    def close(self):
        self._retire(True)
