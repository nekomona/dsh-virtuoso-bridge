"""Offline integration: temporary SSH identity and server on 127.0.0.1 only.

Requires Paramiko, the Lite dependencies, and ssh -G for config resolution.
The server echoes stdin or returns a synthetic resource sample; it executes nothing.
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import secrets
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import unittest

try:
    import paramiko
except ImportError:
    paramiko = None

ROOT = Path(__file__).resolve().parents[1]
CLIENT = '''
import json, sys
from vb_broker_client import install_broker
install_broker()
from virtuoso_bridge.transport.ssh import SSHRunner
runner = SSHRunner(host='127.0.0.2', user='alice', backend='paramiko', connect_timeout=6)
try:
    for i in range(2):
        result = runner.run_command(sys.argv[1] + str(i), timeout=10)
        print(json.dumps([result.returncode, result.stdout, result.stderr]), flush=True)
finally:
    runner.close()
'''


class Echo(socketserver.BaseRequestHandler):
    def handle(self):
        fixture = self.server

        class Auth(paramiko.ServerInterface):
            def get_allowed_auths(self, username):
                return 'publickey'

            def check_auth_publickey(self, username, key):
                if username == 'alice' and key == fixture.identity:
                    with fixture.lock:
                        fixture.auths += 1
                    return paramiko.AUTH_SUCCESSFUL
                return paramiko.AUTH_FAILED

            def check_channel_request(self, kind, chanid):
                return paramiko.OPEN_SUCCEEDED if kind == 'session' else paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

            def check_channel_exec_request(self, channel, command):
                return command == b'sh -l'

        def echo(channel):
            with channel:
                channel.settimeout(10)
                request = bytearray()
                while data := channel.recv(1024):
                    request.extend(data)
                channel.sendall(b'load1 0.25\n' if b'/proc/loadavg' in request else bytes(request))
                channel.send_exit_status(0)
                channel.shutdown_write()

        with fixture.lock:
            fixture.connections += 1
        with paramiko.Transport(self.request) as transport:
            transport.add_server_key(fixture.host_key)
            transport.start_server(server=Auth())
            while transport.is_active():
                channel = transport.accept(0.25)
                if channel is not None:
                    threading.Thread(target=echo, args=(channel,), daemon=True).start()


@unittest.skipUnless(paramiko and shutil.which('ssh'), 'requires Paramiko and ssh -G')
class TestBrokerLoopback(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        server = self.server = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Echo)
        server.daemon_threads = True
        server.auths = server.connections = 0
        server.lock = threading.Lock()
        server.host_key = paramiko.RSAKey.generate(2048)
        server.identity = paramiko.RSAKey.generate(2048)
        server.identity.write_private_key_file(str(self.work / 'id'))
        threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

    def launch(self, trusted_key):
        port = self.server.server_address[1]
        known = self.work / 'known_hosts'
        known.write_text(f'[127.0.0.1]:{port} ssh-rsa {trusted_key.get_base64()}\n', encoding='utf8')
        config = self.work / 'config'
        # Use a loopback alias to exercise Lite's remote (not local) client.
        config.write_text(f'''Host 127.0.0.2
  HostName 127.0.0.1
  Port {port}
  IdentitiesOnly yes
  IdentityFile "{self.work.as_posix()}/id"
  UserKnownHostsFile "{known.as_posix()}"
  GlobalKnownHostsFile none
''', encoding='utf8')
        env = {k: v for k, v in os.environ.items() if not k.startswith(('VB_', 'SSH_', 'PYTHON'))}
        env.update(HOME=str(self.work), USERPROFILE=str(self.work), VB_SSH_CONFIG=str(config),
                   VB_REMOTE_HOST_dsh_hubble='127.0.0.2', VB_REMOTE_USER_dsh_hubble='alice', VB_RUNTIME_PROFILE='dsh_hubble',
                   VB_SSH_BACKEND_dsh_hubble='paramiko',
                   PYTHONPATH=os.pathsep.join(map(str, (ROOT / 'runtime', ROOT / 'virtuoso-bridge-lite' / 'src'))))
        broker = subprocess.Popen([sys.executable, '-B', '-s', str(ROOT / 'runtime' / 'vb_broker_server.py')],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  cwd=self.work, env=env, text=True)
        self.addCleanup(self.stop, broker)
        token = secrets.token_hex(32)
        broker.stdin.write(json.dumps({'token': token}) + '\n')
        broker.stdin.flush()
        address = json.loads(broker.stdout.readline())
        self.client_env = dict(env, VB_PLUGIN_BROKER_PORT=str(address['port']), VB_PLUGIN_BROKER_TOKEN=token)

    def stop(self, broker):
        try:
            broker.communicate(timeout=6)
        except subprocess.TimeoutExpired:
            broker.kill()
            broker.communicate()
            self.fail('broker did not exit on stdin EOF')
        self.assertEqual(broker.returncode, 0)

    def client(self, label):
        result = subprocess.run([sys.executable, '-B', '-s', '-c', CLIENT, label], text=True,
                                capture_output=True, cwd=self.work, env=self.client_env, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        return [json.loads(line) for line in result.stdout.splitlines()]

    def test_reuse_across_processes(self):
        self.launch(self.server.host_key)
        labels = ['watch', 'worker', 'api', 'later']
        with ThreadPoolExecutor(3) as workers:
            results = list(workers.map(self.client, labels[:3]))
        results.append(self.client(labels[-1]))
        for label, rows in zip(labels, results):
            self.assertEqual(rows, [[0, label + str(i), ''] for i in range(2)])
        empty = self.work / 'empty.env'
        empty.touch()
        for _ in range(2):
            probe = subprocess.run([sys.executable, '-B', '-s', str(ROOT / 'runtime' / 'watch_probe.py'),
                                    '--profile', 'dsh_hubble', '--env-file', str(empty)], env=self.client_env,
                                   cwd=self.work, text=True, capture_output=True, timeout=30, check=True)
            self.assertEqual(json.loads(probe.stdout)['metrics'], {'load1': 0.25}, probe.stdout)
        self.assertEqual((self.server.connections, self.server.auths), (1, 1))

    def test_wrong_host_key_fails_before_auth(self):
        self.launch(self.server.identity)
        rows = self.client('reject')
        self.assertEqual([row[0] for row in rows], [255, 255])
        self.assertIn('host key', rows[0][2].lower())
        self.assertEqual((self.server.connections, self.server.auths), (1, 0))


if __name__ == '__main__':
    unittest.main()
