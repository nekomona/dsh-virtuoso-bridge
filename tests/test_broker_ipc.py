"""Offline IPC integration: real subprocess and loopback socket, no SSH."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import secrets
import socket
import struct
import subprocess
import sys
import unittest

RUNTIME = Path(__file__).resolve().parents[1] / 'runtime'
sys.path.insert(0, str(RUNTIME))
import vb_broker_ipc as ipc

DRIVER = '''
import vb_broker_pool
class Pool:
    def __init__(self): self.calls = 0
    def call(self, config, method, args, kwargs):
        if method == 'stats': return self.calls
        self.calls += 1
        if method == 'test_connection': raise RuntimeError(args[0])
        if method == 'download_file': raise vb_broker_pool.BrokerConfigError(args[0])
        if method == 'upload_text': raise ValueError(args[0])
        if method == 'ensure_connected': raise TimeoutError()
        return config, args, kwargs
    def stats(self): return {'calls': self.calls, 'secret': 99} if self.swept else {}
    def sweep(self): self.swept = True
    def close(self): print('closed', flush=True)
vb_broker_pool.Pool = Pool
import vb_broker_server
class FastSweep(vb_broker_server.Server):
    def __init__(self, *args):
        super().__init__(*args)
        self.next_sweep = 0
vb_broker_server.Server = FastSweep
vb_broker_server.main()
'''


class TestBroker(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.token = secrets.token_hex(32)
        cls.key = bytes.fromhex(cls.token)
        cls.proc = subprocess.Popen([sys.executable, '-B', '-E', '-s', '-c', DRIVER],
                                    cwd=RUNTIME, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, text=True)
        cls.addClassCleanup(cls.stop)
        cls.proc.stdin.write(json.dumps({'token': cls.token}) + '\n')
        cls.proc.stdin.flush()
        cls.port = json.loads(cls.proc.stdout.readline())['port']

    @classmethod
    def stop(cls):
        try:
            out, err = cls.proc.communicate(timeout=4)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.communicate()
            raise
        if cls.proc.returncode or not out.endswith('closed\n') or err or cls.token in out:
            raise AssertionError('broker did not close cleanly')

    def rpc(self, method='stats', args=(), **kwargs):
        return ipc.call(self.port, self.token, {'role': 'mock'}, method, args, kwargs)

    def test_parallel_roundtrip(self):
        def check(i):
            data = (i, b'\xff\x00' * 65536, ['t', []], ('你好', None, False))
            self.assertEqual(self.rpc('run_command', data, env={'b': b'abc'}),
                             ({'role': 'mock'}, data, {'env': {'b': b'abc'}}))
        with ThreadPoolExecutor(6) as workers:
            list(workers.map(check, range(20)))

    def test_maintenance_counters(self):
        self.rpc()
        stats = json.loads(self.proc.stdout.readline())['stats']
        self.assertEqual(set(stats), {'calls'})
        self.assertIsInstance(stats['calls'], int)

    def test_failures(self):
        with self.assertRaisesRegex(RuntimeError, 'SSH host outside broker profile'):
            self.rpc('download_file', ('host',))
        for method in ('download_file', 'upload_text'):
            with self.assertRaises(RuntimeError) as failure:
                self.rpc(method, (self.token,))
            self.assertNotIn(self.token, str(failure.exception))
        with self.assertRaises(ConnectionError):
            ipc.call(self.port, '00' * 32, {}, 'run_command', (), {})
        with self.assertRaisesRegex(RuntimeError, 'invalid request'):
            self.rpc('open')
        with self.assertRaises(RuntimeError) as ctx:
            self.rpc('test_connection', (self.token,))
        self.assertNotIn(self.token, str(ctx.exception))
        with self.assertRaises(TimeoutError):
            self.rpc('ensure_connected')

    def test_replay_tamper_and_length(self):
        before = self.rpc()
        def connect():
            return socket.create_connection(('127.0.0.1', self.port), timeout=3)
        with connect() as sock:
            pair = ipc.handshake(sock, self.key, server=False)
            ipc.send_frame(sock, self.key, pair, b'request', ({}, 'run_command', (), {}))
            self.assertTrue(ipc.receive_frame(sock, self.key, pair, b'reply', 3)[0])
        for mode in ('replay', 'tamper', 'oversize'):
            with connect() as sock:
                fresh = ipc.handshake(sock, self.key, server=False)
                if mode == 'oversize':
                    sock.sendall(struct.pack('!I', ipc.MAX_FRAME + 1))
                else:
                    ipc.send_frame(sock, self.key, pair if mode == 'replay' else fresh,
                                   b'request' if mode == 'replay' else b'reply',
                                   ({}, 'run_command', (), {}))
                try:
                    self.assertEqual(sock.recv(1), b'')
                except ConnectionResetError:
                    pass
        self.assertEqual(self.rpc(), before + 1)


if __name__ == '__main__':
    unittest.main()
