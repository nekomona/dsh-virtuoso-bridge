import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

function findPython() {
  for (const candidate of [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['-c', 'import sys'], { stdio: 'ignore', timeout: 15_000 })
    if (!probe.error && probe.status === 0) return candidate
  }
  return undefined
}

const PYTHON = findPython()
const NO_PYTHON = PYTHON ? false : 'no python3 interpreter on PATH (set VB_TEST_PYTHON)'

const probeSource = [
  'import json, sys, types',
  'from pathlib import Path',
  'sys.path.insert(0, str(Path("runtime").resolve()))',
  'import vb_pdk',
  'import vb_script_exec',
  'fake = types.SimpleNamespace(VirtuosoClient=object, SpectreSimulator=object, SpectrePool=object, SanitizingClient=object)',
  'namespace = vb_script_exec.JobRunner(Path("."))._namespace(fake)',
  'missing = None',
  'try:',
  '    vb_pdk.describe_pdk("Missing")',
  'except ValueError as exc:',
  '    missing = str(exc)',
  'payload = {',
  '    "list": vb_pdk.list_pdk(refresh=True),',
  '    "search": vb_pdk.search_pdk("nmos"),',
  '    "describe": vb_pdk.describe_pdk("MyPDK"),',
  '    "namespace": [name for name in ("list_pdk", "search_pdk", "describe_pdk", "pdk") if name in namespace],',
  '    "missing": missing,',
  '}',
  'Path(sys.argv[1]).write_text(json.dumps(payload), encoding="utf-8")',
].join('\n')

test('PDK helpers discover a server-local tree and are exposed to scripts', { skip: NO_PYTHON }, () => {
  const root = mkdtempSync(path.join(ROOT, '.tmp-pdk-test-'))
  try {
    const lib = path.join(root, 'MyPDK')
    mkdirSync(path.join(lib, 'nmos_lvt', 'symbol'), { recursive: true })
    writeFileSync(path.join(lib, 'nmos_lvt', 'data.dm'), '')
    writeFileSync(path.join(lib, 'cdsinfo.tag'), '')
    mkdirSync(path.join(lib, 'models'))
    writeFileSync(path.join(lib, 'models', 'models.scs'), '')
    mkdirSync(path.join(lib, 'setup'))
    writeFileSync(path.join(lib, 'setup', 'display.drf'), '')
    const cds = path.join(root, 'cds.lib')
    writeFileSync(cds, 'DEFINE MyPDK ' + lib + '\n')
    const probe = path.join(root, 'probe.py')
    writeFileSync(probe, probeSource)
    const output = path.join(root, 'out.json')
    const run = spawnSync(PYTHON, [probe, output], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { VB_PDK_ROOTS: root, VB_CDS_LIB: cds }),
      stdio: 'ignore',
      timeout: 60_000,
    })
    assert.equal(run.error, undefined)
    assert.equal(run.status, 0)
    const data = JSON.parse(readFileSync(output, 'utf8'))
    assert.equal(data.list.ok, true)
    assert.equal(data.list.libs.length, 1)
    assert.equal(data.list.libs[0].lib, 'MyPDK')
    assert.equal(data.list.libs[0].kind, 'pdk')
    assert.equal(data.list.libs[0].cells, 1)
    assert.equal(data.list.libs[0].symbols, 1)
    assert.ok(data.list.libs[0].models.includes('models.scs'))
    assert.equal(data.search.hits[0].cell, 'nmos_lvt')
    assert.deepEqual(data.search.hits[0].views, ['symbol'])
    assert.equal(data.describe.cells, 1)
    assert.equal(data.describe.views.symbol, 1)
    assert.ok(data.describe.display_drf.endsWith('display.drf'))
    assert.deepEqual(data.namespace, ['list_pdk', 'search_pdk', 'describe_pdk', 'pdk'])
    assert.match(data.missing, /unknown PDK lib/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
