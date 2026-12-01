import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const FIXTURES = path.join(HERE, 'fixtures')
const RUNTIME = path.join(ROOT, 'runtime')

function findPython() {
  for (const candidate of [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8', timeout: 15_000 })
    if (probe.status === 0 && probe.stdout.trim() === '3') return candidate
  }
  return undefined
}

const PYTHON = findPython()
const NO_PYTHON = PYTHON ? false : 'no python3 interpreter on PATH (set VB_TEST_PYTHON to one)'

const SCRIPT = String.raw`
import json, sys
sys.path.insert(0, ${JSON.stringify(RUNTIME)})
import vb_plugin_env as env

class Result:
    def __init__(self, stdout="", returncode=0):
        self.stdout = stdout
        self.stderr = ""
        self.returncode = returncode

class Runner:
    def __init__(self, output):
        self.output = output
        self.commands = []
    def run_command(self, command, timeout=None):
        self.commands.append({"command": command, "timeout": timeout})
        return Result(self.output)

class Client:
    def __init__(self, output):
        self._profile = "dsh_lab"
        self._ssh_runner = Runner(output)

assert env.select_remote_python("CMD:/usr/bin/python3\nPYOK 3 11\n") == ("/usr/bin/python3", 3, 11)
assert env.select_remote_python("CMD:/opt/cadence/python3\nPYOK 2 7\n") == ("/opt/cadence/python3", 2, 7)
assert env.select_remote_python("CMD:NONE\n") is None
assert env.select_remote_python("CMD:/bad/python3\n") is None, "a wrapper that fails the payload is rejected"

client = Client("CMD:/usr/bin/python3\nPYOK 3 11\n")
assert env.detect_remote_python(client) == ("/usr/bin/python3", 3, 11)
assert env.detect_remote_python(client) == ("/usr/bin/python3", 3, 11)
assert len(client._ssh_runner.commands) == 1, "detection is cached on the client"
command = client._ssh_runner.commands[0]["command"]
assert "/usr/bin/python3" in command
assert command.index("/usr/bin/python3") < command.rindex("python3"), "absolute system Python precedes PATH lookup"
assert "PYOK %d %d" in command, "the probe exercises a real payload, not just --version"
assert "command -v" in command
assert env.install_remote_python_patch() is None, "a client without upstream detection is left alone"
print(json.dumps({"ok": True}))
`

test('remote Python detection rejects shell wrappers and prefers a real interpreter', { skip: NO_PYTHON }, () => {
  const run = spawnSync(PYTHON, ['-c', SCRIPT], {
    cwd: ROOT,
    env: { ...process.env, PYTHONPATH: FIXTURES },
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.equal(run.status, 0, run.stderr || run.stdout)
  const payload = JSON.parse(run.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1))
  assert.equal(payload.ok, true)
})
