import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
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

const ROOT_DIR = '/home/username/.virtuoso-bridge'
const CLIENT = 'client1'
const USER_LEVEL = ROOT_DIR + '/virtuoso_bridge_username'
const CLIENT_LEVEL = USER_LEVEL + '/' + CLIENT
const HELPER_DIR = CLIENT_LEVEL + '/x11'
const HELPER_PATH = HELPER_DIR + '/x11_dismiss_dialog.py'

test('X11 helper predeployment secures every level, retries safely and never runs mkdir -p', { skip: NO_PYTHON }, () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'vb-x11-'))
  const script = String.raw`
import json, os, shlex, sys
sys.path.insert(0, os.getcwd())
import vb_sidecar
from virtuoso_bridge.virtuoso import x11

ROOT = "/home/username/.virtuoso-bridge"
CLIENT = "client1"

class Result:
    def __init__(self, returncode=0, stdout="", stderr=""):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr

class Runner:
    user = "username"

    def __init__(self, files=None, dir_fail=None, upload_errors=0, upload_rc=None):
        self.files = set(files or ())
        self.dir_fail = dir_fail
        self.upload_errors = upload_errors
        self.upload_rc = upload_rc
        self.uploaded = []
        self.commands = []
        self.dir_prep_calls = 0
        self.dir_levels = []

    def run_command(self, command, timeout=None):
        self.commands.append(command)
        if command.startswith("umask ") or "vb_ensure_dir-for-x11" in command:
            self.dir_prep_calls += 1
            if self.dir_fail:
                return Result(self.dir_fail[0], stderr=self.dir_fail[1])
            for part in command.splitlines()[-1].split(" && "):
                part = part.strip()
                if part.startswith("vb_ensure_dir "):
                    level = shlex.split(part)[1]
                    if level not in self.dir_levels:
                        self.dir_levels.append(level)
            return Result(0)
        if command.startswith("test -s "):
            return Result(0 if shlex.split(command)[2] in self.files else 1)
        return Result(0)

    def upload(self, local_path, remote_path, **kwargs):
        self.uploaded.append({"local": str(local_path), "remote": remote_path})
        if self.upload_errors > 0:
            self.upload_errors -= 1
            raise RuntimeError("simulated upload failure")
        if self.upload_rc is not None:
            return Result(self.upload_rc, stderr="simulated tar failure")
        self.files.add(remote_path)
        return Result(0)

def run(root, files=None, dir_fail=None, upload_errors=0, upload_rc=None):
    os.environ["VB_REMOTE_SCRATCH_ROOT"] = root
    os.environ["VB_CLIENT_ID"] = CLIENT
    remote_dir = root.rstrip("/") + "/virtuoso_bridge_username/" + CLIENT + "/x11"
    remote_path = remote_dir + "/x11_dismiss_dialog.py"
    runner = Runner(files=files, dir_fail=dir_fail, upload_errors=upload_errors, upload_rc=upload_rc)
    runtime = vb_sidecar.BridgeRuntime(profile="prof", local=False, timeout=10)
    runtime.scratch_root = root
    ssh = type("SSH", (), {"gui_runner": runner})()
    vb_sidecar._STDERR_TAIL.clear()
    raised = None
    try:
        runtime._prepare_dialog_helper(ssh)
    except Exception as error:
        raised = "%s: %s" % (type(error).__name__, error)
    return {
        "root": root,
        "remoteDir": remote_dir,
        "remotePath": remote_path,
        "dirPrep": runner.dir_prep_calls,
        "levels": runner.dir_levels,
        "uploads": runner.uploaded,
        "commands": runner.commands,
        "warn": list(vb_sidecar._STDERR_TAIL),
        "raised": raised,
        "upstreamFallback": list(x11.ENSURE_HELPER_CALLS),
    }

remote_dir = ROOT + "/virtuoso_bridge_username/" + CLIENT + "/x11"
remote_path = remote_dir + "/x11_dismiss_dialog.py"

out = {}
out["fresh"] = run(ROOT)
out["cached"] = run(ROOT, files={remote_path})
out["symlink"] = run(ROOT, dir_fail=(73, "remote x11 directory is a symlink: " + remote_dir))
out["not_dir"] = run(ROOT, dir_fail=(73, "unsafe remote x11 directory: " + remote_dir))
out["owner"] = run(ROOT, dir_fail=(75, "remote x11 directory has wrong owner: " + remote_dir))
out["not_private"] = run(ROOT, dir_fail=(76, "remote x11 directory is not private: " + remote_dir))
out["stat"] = run(ROOT, dir_fail=(74, ""))
out["retry"] = run(ROOT, upload_errors=1)
out["all_fail"] = run(ROOT, upload_errors=5)
out["upload_rc"] = run(ROOT, upload_rc=2)
out["tmp"] = run("/tmp")
print(json.dumps(out))
`
  const result = spawnSync(PYTHON, ['-c', script], {
    cwd: RUNTIME,
    env: {
      PATH: process.env.PATH,
      PYTHONPATH: FIXTURES,
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      VB_PLUGIN_DATA_DIR: dataDir,
    },
    encoding: 'utf8',
    timeout: 60_000,
  })
  try {
    assert.equal(result.status, 0, result.stderr)
    const out = JSON.parse(result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1))

    const levels = [USER_LEVEL, CLIENT_LEVEL, HELPER_DIR]
    const noMkdir = (entry) => entry.commands.every((command) => !command.includes('mkdir -p'))
    const usedPrelude = (entry) => entry.commands.some((command) => command.includes('vb_ensure_dir-for-x11'))

    for (const name of ['fresh', 'cached', 'symlink', 'not_dir', 'owner', 'not_private', 'stat', 'retry', 'all_fail', 'upload_rc', 'tmp']) {
      assert.deepEqual(out[name].upstreamFallback, [], name + ' must not call the upstream deployer')
      assert.equal(out[name].raised, null, name + ' must never fail the runtime')
      assert.ok(noMkdir(out[name]), name + ' must not run a bare mkdir -p')
    }

    // Fresh tree: every level is created/verified privately, then uploaded once.
    assert.equal(out.fresh.dirPrep, 2)
    assert.deepEqual(out.fresh.levels, levels)
    assert.equal(out.fresh.uploads.length, 1)
    assert.equal(out.fresh.uploads[0].remote, HELPER_PATH)
    assert.match(out.fresh.uploads[0].local, /x11\.py$/)
    assert.ok(usedPrelude(out.fresh))
    // The directory probe runs before the helper check, and one failed
    // level stops the chain (&&) instead of being masked by a later success.
    assert.match(out.fresh.commands[0], /vb_ensure_dir-for-x11/)
    assert.match(out.fresh.commands[1], /^test -s /)
    assert.ok(out.fresh.commands[0].includes(' && vb_ensure_dir '))
    assert.match(out.fresh.warn.at(-1), /X11 dialog helper ready/)

    // Cache hit: the parent chain is still verified before returning, quietly.
    assert.equal(out.cached.dirPrep, 1)
    assert.deepEqual(out.cached.levels, levels)
    assert.equal(out.cached.uploads.length, 0)
    assert.ok(usedPrelude(out.cached))
    assert.match(out.cached.commands[0], /vb_ensure_dir-for-x11/)
    assert.match(out.cached.commands[1], /^test -s /)
    assert.equal(out.cached.warn.length, 0)

    // Unsafe directories stop before any upload and keep a diagnosable log.
    for (const name of ['symlink', 'owner']) {
      assert.equal(out[name].uploads.length, 0, name + ' must not upload')
      assert.equal(out[name].dirPrep, 1)
      assert.match(out[name].warn.join('\n'), /predeployment skipped/)
      assert.ok(out[name].warn.join('\n').includes(HELPER_DIR), name + ' logs the rejected path')
      assert.ok(usedPrelude(out[name]))
    }
    assert.match(out.symlink.warn.join('\n'), /is a symlink/)
    assert.match(out.symlink.warn.join('\n'), /remove or rename/)
    assert.match(out.symlink.warn.join('\n'), /\(exit 73\)/)
    assert.match(out.symlink.warn.join('\n'), /no helper was uploaded/)
    assert.match(out.not_dir.warn.join('\n'), /unsafe remote x11 directory/)
    assert.match(out.not_dir.warn.join('\n'), /symlink or not a real directory/)
    assert.match(out.not_dir.warn.join('\n'), /remove or rename/)
    assert.match(out.owner.warn.join('\n'), /wrong owner/)
    assert.match(out.owner.warn.join('\n'), /different account/)
    assert.match(out.owner.warn.join('\n'), /\(exit 75\)/)
    assert.match(out.not_private.warn.join('\n'), /chmod 700/)
    assert.match(out.not_private.warn.join('\n'), /chmod -R/)
    assert.ok(out.not_private.warn.join('\n').includes(HELPER_DIR))
    assert.match(out.stat.warn.join('\n'), /remote stat could not read/)
    assert.match(out.stat.warn.join('\n'), /\(exit 74\)/)
    assert.ok(out.stat.warn.join('\n').includes(HELPER_DIR))

    // First upload fails: the retry re-verifies the same levels, still no mkdir -p.
    assert.equal(out.retry.uploads.length, 2)
    assert.equal(out.retry.dirPrep, 3)
    assert.deepEqual(out.retry.levels, levels)
    assert.match(out.retry.warn.at(-1), /X11 dialog helper ready/)

    // Exhausted retries and a non-zero upload result are reported, not fatal.
    for (const name of ['all_fail', 'upload_rc']) {
      assert.equal(out[name].uploads.length, 2)
      assert.equal(out[name].dirPrep, 3)
      assert.match(out[name].warn.join('\n'), /predeployment skipped/)
      assert.ok(out[name].warn.join('\n').includes(HELPER_PATH), name + ' logs the helper path')
    }
    assert.match(out.all_fail.warn.join('\n'), /simulated upload failure/)
    assert.match(out.upload_rc.warn.join('\n'), /simulated tar failure/)

    // The default /tmp root is never touched; only the levels below it are.
    assert.deepEqual(out.tmp.levels, ['/tmp/virtuoso_bridge_username', '/tmp/virtuoso_bridge_username/client1', '/tmp/virtuoso_bridge_username/client1/x11'])
    assert.equal(out.tmp.levels.includes('/tmp'), false)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
})
