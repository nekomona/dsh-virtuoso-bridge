import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const python = [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean)
  .find(cmd => spawnSync(cmd, ['-V'], { timeout: 5000 }).status === 0)
const skip = !python ? 'Python unavailable' : !existsSync(new URL('../virtuoso-bridge-lite/src/virtuoso_bridge/transport/ssh.py', import.meta.url)) ? 'submodule unavailable' : false

test('real SSHRunner uses the broker for commands and bounded transfers; no retries on IPC failure', { skip }, () => {
  const result = spawnSync(python, ['-B', '-c', String.raw`
import os, sys, tempfile, subprocess
from pathlib import Path
from unittest.mock import Mock, patch
sys.path[:0] = ['runtime', 'virtuoso-bridge-lite/src']
from virtuoso_bridge.transport import paramiko_backend
from virtuoso_bridge.transport.ssh import SSHRunner
from vb_plugin_env import isolate_runtime_env

for key in list(os.environ):
    if key.startswith('VB_'):
        del os.environ[key]
call = Mock()
sys.modules['vb_broker_ipc'] = Mock(call=call)
native = paramiko_backend.ParamikoSessionBackend
with tempfile.TemporaryDirectory() as tmp, patch.object(native, '__init__', return_value=None) as init:
    env = Path(tmp) / 'empty.env'
    env.touch()
    isolate_runtime_env(env)
    assert paramiko_backend.ParamikoSessionBackend is native
    os.environ.update(VB_PLUGIN_BROKER_PORT='3456', VB_PLUGIN_BROKER_TOKEN='capability')
    isolate_runtime_env(env)
    assert not any(k.startswith('VB_PLUGIN_BROKER_') for k in os.environ)
    isolate_runtime_env(env)  # repeated jobs in a worker
    runner = SSHRunner('remote', backend='paramiko', ssh_config_path=env)
    call.return_value = (0, 'result', '')
    assert runner.run_command('echo result').stdout == 'result'
    port, token, cfg, method, args, kwargs = call.call_args.args
    assert (port, token, method, args) == (3456, 'capability', 'run_command', ['echo result'])
    assert cfg['host'] == 'remote' and cfg['ssh_config_path'] == str(env) and kwargs['timeout'] > 0
    runner.upload_text('hello', '/tmp/remote')
    assert call.call_args.args[3] == 'upload_text' and call.call_args.args[4][1] == b'hello'
    dest = Path(tmp) / 'local-only-name'
    call.return_value = (0, b'\x00\xff', '')
    assert runner.download('/tmp/remote', dest).returncode == 0
    assert dest.read_bytes() == b'\x00\xff' and call.call_args.args[4] == ['/tmp/remote']
    assert dest.name not in repr(call.call_args)
    call.return_value = (1, b'', 'failed')
    assert runner.download('/tmp/remote', dest).returncode == 1 and dest.read_bytes() == b'\x00\xff'
    call.reset_mock()
    call.side_effect = TimeoutError()
    try:
        runner.run_command('once')
        raise AssertionError('expected timeout')
    except subprocess.TimeoutExpired:
        pass
    assert call.call_count == 1 and not init.called
    call.side_effect = None
    call.return_value = (-10001, b'', 'too large before transfer')
    with patch.object(native, 'download_file', return_value=(0, '', '')) as fallback, patch.object(native, 'close'):
        assert runner.download('/tmp/remote', dest).returncode == 0
        fallback.assert_called_once()
        assert 0 < fallback.call_args.kwargs['timeout'] <= 600
        runner.close()
    assert call.call_count == 2 and init.call_count == 1
`], { cwd, encoding: 'utf8', timeout: 15000 })
  assert.equal(result.status, 0, result.stderr || String(result.error))
})
