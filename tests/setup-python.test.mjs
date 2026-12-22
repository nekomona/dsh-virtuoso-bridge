import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { BridgeManager } from '../lib/manager.js'
import {
  PYTHON_REQUIREMENT,
  SetupManager,
  pythonRequirementMessage,
  pythonVersionSupported,
} from '../lib/setup.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function probe(version, { ok = true } = {}) {
  const [major, minor] = version.split('.').map(Number)
  return {
    ok,
    major,
    minor,
    version,
    command: 'python',
    executable: '/bin/python',
    detail: `Python ${version}`,
  }
}

function stubbedBackends() {
  return {
    openssh: { available: true, path: 'ssh', version: 'OpenSSH_9' },
    paramiko: { installed: true, version: '3.5.0', socks: true },
    supported: ['openssh', 'paramiko'],
    preferred: 'paramiko',
    needsConfirmation: false,
    extra: [],
  }
}

async function withSetup(run) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-setup-python-'))
  try {
    const setup = new SetupManager({
      pluginDir: ROOT,
      dataDir,
      store: {
        snapshot: () => ({ pythonPath: 'python', source: { mode: 'bundled' }, cacheDir: '', installSshExtra: false }),
        onChange: () => () => {},
      },
      log: () => {},
    })
    setup.backendStatus = async () => stubbedBackends()
    setup.resolveSource = async () => ({ mode: 'bundled', dir: path.join(ROOT, 'virtuoso-bridge-lite'), detail: 'bundled' })
    setup.sourceInfo = async (source) => ({ mode: source.mode, exists: true })
    await run(setup, dataDir)
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
}

test('Python version support uses the 3.9+ requirement', () => {
  assert.equal(pythonVersionSupported(probe('3.8.13')), false)
  assert.equal(pythonVersionSupported(probe('3.9.0')), true)
  assert.equal(pythonVersionSupported(probe('3.13.5')), true)
  assert.equal(pythonVersionSupported(probe('4.0.0')), true)
  assert.equal(pythonVersionSupported(probe('3.12.0', { ok: false })), false)
  assert.equal(pythonVersionSupported(undefined), false)
  assert.match(pythonRequirementMessage(probe('3.8.13')), /Python >= 3\.9 is required/)
})

test('preflight reports an unsupported local Python before environment setup', async () => {
  await withSetup(async (setup) => {
    setup.basePython = async () => probe('3.8.13')
    const preflight = await setup.preflight()
    assert.equal(preflight.python.ok, false)
    assert.equal(preflight.python.version, '3.8.13')
    assert.equal(preflight.python.required, PYTHON_REQUIREMENT)
    assert.match(preflight.message, /Python >= 3\.9 is required/)
    assert.equal(preflight.needsConfirmation, false)

    setup.basePython = async () => probe('3.13.0')
    const supported = await setup.preflight()
    assert.equal(supported.python.ok, true)
    assert.equal(supported.python.required, PYTHON_REQUIREMENT)
  })
})

test('install fails on an unsupported Python without creating the venv', async () => {
  await withSetup(async (setup) => {
    setup.basePython = async () => probe('3.8.13')
    const result = await setup.install()
    assert.equal(result.ok, false)
    assert.match(result.error, /Python >= 3\.9 is required/)
    assert.equal(await fs.access(setup.venvDir).then(() => true, () => false), false)
  })
})

test('manager install stops before setup when local Python is unsupported', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-manager-python-'))
  try {
    let installCalled = false
    const setup = {
      preflight: async () => ({
        python: {
          ok: false,
          version: '3.8.13',
          executable: '/bin/python',
          required: PYTHON_REQUIREMENT,
          detail: pythonRequirementMessage(probe('3.8.13')),
        },
        backends: stubbedBackends(),
        needsConfirmation: false,
      }),
      install: async () => {
        installCalled = true
        return { ok: true }
      },
    }
    const manager = new BridgeManager({
      ctx: undefined,
      pluginDir: ROOT,
      dataDir,
      store: { snapshot: () => ({}) },
      setup,
      credentials: undefined,
      userQuestions: undefined,
      log: () => {},
      version: 'test',
    })
    try {
      const result = await manager.install()
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'python-unsupported')
      assert.match(result.error, /Python >= 3\.9 is required/)
      assert.equal(installCalled, false)
    } finally {
      await manager.dispose()
    }
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
  }
})
