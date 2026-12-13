"""Offline pool tests: real pinned session lease, no SSH server or Paramiko needed."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from io import BytesIO
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'runtime'), str(ROOT / 'virtuoso-bridge-lite/src')]
import vb_broker_pool as broker
from virtuoso_bridge.transport.paramiko_backend import ParamikoSessionBackend, _Deadline


class OfflineBackend(ParamikoSessionBackend):
    def __init__(self, **params):
        self._connect_lock = threading.RLock()
        self._session_gate = threading.BoundedSemaphore(params['max_sessions'])
        self._target_client = self._jump_client = self._jump_channel = None
        self.auth = Mock()
        self.execute = Mock(return_value=(0, 'ok', ''))

    def ensure_connected(self, timeout=None):
        self.auth()
        self._target_client = Mock()

    def run_command(self, command, timeout):
        with self._session_lease(_Deadline.start(timeout), command):
            return self.execute(command)


class PoolTests(unittest.TestCase):
    def setUp(self):
        self.backends = []

        def factory(**params):
            backend = OfflineBackend(**params)
            self.backends.append(backend)
            return backend

        self.pool = broker.Pool(factory=factory, env=dict(
            VB_RUNTIME_PROFILE='T', VB_REMOTE_HOST_T='a', VB_REMOTE_USER_T='alice',
            VB_SPECTRE_HOST_T='b', VB_SSH_MAX_SESSIONS_T='2'))
        self.addCleanup(self.pool.close)
        self.cfg = dict(host='a', user='alice', max_sessions=2)

    def run_cmd(self, **overrides):
        return self.pool.call({**self.cfg, **overrides}, 'run_command', ['cmd'], {'timeout': 5})

    def test_concurrent_single_flight_and_channel_limit(self):
        both = threading.Barrier(2, timeout=5)
        with ThreadPoolExecutor(8) as workers:
            list(workers.map(lambda _: self.run_cmd(), range(40)))
            backend, = self.backends
            backend.auth.assert_called_once()
            backend._target_client.get_transport().set_keepalive.assert_called_once_with(30)
            def command(_):
                both.wait()
                self.assertFalse(backend._session_gate.acquire(blocking=False))
                both.wait()
            backend.execute.side_effect = command
            list(workers.map(lambda _: self.run_cmd(), range(8)))
        self.assertEqual(self.pool.stats()['connections'], 1)
        self.assertEqual(self.pool.stats()['calls'], 48)

    def test_profile_lookup_preserves_platform_and_identity_case(self):
        for profile in ('dsh_hubble', 'dsh_HuBbLe'):
            env = dict(VB_RUNTIME_PROFILE=profile, VB_REMOTE_HOST_DSH_HUBBLE='ServerA',
                       VB_REMOTE_USER_DSH_HUBBLE='Alice', VB_SSH_MAX_SESSIONS_DSH_HUBBLE='2')
            cfg = dict(host='ServerA', user='Alice', max_sessions=2)
            win = broker._snapshot(env, windows=True)
            self.assertEqual(broker._config(win, **cfg)['user'], 'Alice')
            with self.assertRaisesRegex(broker.BrokerConfigError, 'SSH user'):
                broker._config(win, **dict(cfg, user='alice'))
            with self.assertRaisesRegex(broker.BrokerConfigError, 'SSH host'):
                broker._config(broker._snapshot(env, windows=False), **cfg)
            exact = {k.replace('DSH_HUBBLE', profile): v for k, v in env.items()}
            self.assertEqual(broker._config(broker._snapshot(exact, windows=False), **cfg)['host'], 'ServerA')

    def test_route_and_method_pinning(self):
        for opts in [dict(host='c'), dict(user='root'), dict(jump_host='b'), dict(ssh_cmd='other'),
                     dict(max_sessions=3), dict(ssh_config_path='other'), dict(ssh_key_path='other'),
                     dict(proxy_url='socks5://other')]:
            with self.assertRaises(ValueError):
                self.run_cmd(**opts)
        with self.assertRaises(ValueError):
            self.pool.call(self.cfg, 'upload_tar', [], {})
        self.assertFalse(self.backends)
        self.run_cmd()
        self.run_cmd(host='b')
        self.assertEqual(self.pool.stats()['connections'], 2)
        self.assertNotIn('alice', str(self.pool.call({}, 'stats', [], {})))

    def test_no_replay_auth_cooldown_and_recovery(self):
        self.run_cmd()
        backend, = self.backends
        backend.execute.side_effect = OSError('unknown result')
        with self.assertRaisesRegex(OSError, 'unknown result'):
            self.run_cmd()
        self.assertEqual(backend.execute.call_count, 2)
        backend.close()
        backend.auth.side_effect = OSError('denied')
        with self.assertRaisesRegex(OSError, 'denied'):
            self.run_cmd()
        for _ in range(8):
            with self.assertRaisesRegex(OSError, 'deferred'):
                self.run_cmd()
        self.assertEqual(backend.auth.call_count, 2)
        backend.auth.side_effect = backend.execute.side_effect = None
        with patch.object(broker.time, 'monotonic', return_value=broker.time.monotonic() + 10):
            self.run_cmd()
        self.assertEqual(self.pool.stats()['connections'], 2)
        self.assertEqual(self.pool.stats()['backoffs'], 8)

    def test_reset_clears_backoff_and_drains_inflight(self):
        self.run_cmd()
        failed, = self.backends
        failed.close()
        failed.auth.side_effect = OSError('denied')
        with self.assertRaises(OSError):
            self.run_cmd()
        self.pool.reset()
        self.assertEqual(self.pool.stats()['failures'], 0)
        self.run_cmd()
        active = self.backends[-1]
        def reset(_):
            self.pool.reset()
            self.run_cmd()
            self.assertIsNot(active, self.backends[-1])
            self.assertIsNotNone(active._target_client)
        active.execute.side_effect = reset
        self.run_cmd()
        self.assertIsNone(active._target_client)

    def test_idle_sweep_and_close_never_interrupt_inflight(self):
        self.run_cmd()
        backend, = self.backends
        self.pool._idle = 0
        backend.execute.side_effect = lambda _: self.pool.sweep()
        self.run_cmd()
        self.assertIsNotNone(backend._target_client)
        self.pool.sweep()
        self.assertIsNone(backend._target_client)
        self.assertEqual(self.pool.stats()['expired'], 1)
        self.run_cmd()
        latest = self.backends[-1]
        def shutdown(_):
            self.pool.close()
            self.assertIsNotNone(latest._target_client)
        latest.execute.side_effect = shutdown
        self.run_cmd()
        self.assertIsNone(latest._target_client)
        with self.assertRaises(RuntimeError):
            self.run_cmd()

    @patch.object(broker, 'MAX_TRANSFER', 4)
    def test_bytes_only_transfer_and_size_handoff(self):
        self.run_cmd()
        backend, = self.backends
        backend.upload_text = Mock(return_value=(0, '', ''))
        self.pool.call(self.cfg, 'upload_text', ['put', b'abc'], {'timeout': 3})
        self.assertEqual(backend.upload_text.call_args.args[1], b'abc')
        with self.assertRaises(ValueError):
            self.pool.call(self.cfg, 'upload_text', ['put', 'localpath'], {'timeout': 3})
        sftp = Mock()
        backend._sftp = lambda *_: nullcontext(sftp)
        def download():
            return self.pool.call(self.cfg, 'download_file', ['/remote'], {'timeout': 3})
        sftp.stat.return_value.st_size = 5
        self.assertEqual(download()[0], -10001)
        sftp.open.assert_not_called()
        sftp.stat.return_value.st_size = 4
        for data, rc in [(b'abcd', 0), (b'abcde', 1)]:
            stream = BytesIO(data)
            stream.settimeout = Mock()
            sftp.open.return_value = stream
            result = download()
            self.assertEqual(result[:2], (rc, data if not rc else b''))


if __name__ == '__main__':
    unittest.main()
