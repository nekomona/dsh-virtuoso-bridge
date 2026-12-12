import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { MAX_SCRIPT_BYTES } from './script-source.js'

const worker = fileURLToPath(new URL('../runtime/vb_confined.py', import.meta.url))

// DSH Desktop launches its Windows ACL runner with the Electron host binary.
// Without Node mode it may open a GUI and exit successfully without running Python.
export function runnerEnvironment(runner, source = process.env) {
  const env = Object.fromEntries(Object.entries(source).filter(([key]) =>
    /^(path|systemroot|windir|temp|tmp|tmpdir|lang|lc_all)$/i.test(key)))
  if (runner === process.execPath && (process.versions.electron || source.ELECTRON_RUN_AS_NODE === '1')) {
    env.ELECTRON_RUN_AS_NODE = '1'
  }
  return env
}

// One process per call: a persistent worker cannot follow session policy changes.
export async function runConfinedScript(provider, policy, python, args, signal) {
  if (!provider?.confine || !path.isAbsolute(policy.workspaceRoot ?? '') || !path.isAbsolute(python ?? '')) {
    throw new Error('Sandbox or interpreter unavailable; unconfined execution would require Full access.')
  }
  if (args.runtime || args.connection || args.connect === true) throw new Error('Bridge connections require Full access.')
  if (!!args.code?.trim() === !!args.path?.trim()) throw new Error('Supply either code or path.')
  if (Buffer.byteLength(args.code ?? '') > MAX_SCRIPT_BYTES) throw new Error('Script exceeds size limit.')
  const input = JSON.stringify({ code: args.code, path: args.path?.trim(), limit: MAX_SCRIPT_BYTES })
  const command = [python, '-I', '-B', '-X', 'utf8', worker]
  const wrapped = await provider.confine(command, policy, signal)
  const [runner, ...argv] = wrapped.argv
  if (!runner || runner === python || !['partial', 'full'].includes(wrapped.enforcement)) {
    throw new Error('Missing sandbox wrapper; refusing execution.')
  }
  // Keep Python data on stdin, not in argv, the plugin cache or shell text.
  const env = runnerEnvironment(runner)
  const timeout = Math.min(86400000, Math.max(1000, (args.timeoutSec ?? 3600) * 1000))
  return new Promise((resolve, reject) => {
    const child = execFile(runner, argv, {
      cwd: policy.workspaceRoot, env, timeout, signal, windowsHide: true, maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      const label = 'DSH sandbox: ' + policy.mode + ' (' + wrapped.enforcement + ')'
      if (error) {
        const denied = wrapped.denialSignatures?.some(s => stderr.toLowerCase().includes(s.toLowerCase()))
        reject(new Error(label + (denied ? ' — possible file access denial' : '') + '\n' +
          (stderr.trim() || error.message).slice(0, 6000)))
        return
      }
      const marker = stdout.lastIndexOf('\nVB_RESULT:')
      if (marker < 0) {
        const detail = (stderr.trim() || stdout.trim()).slice(-1500)
        return reject(new Error(label + ': worker returned no result (runner: ' + path.basename(runner) +
          ', Node mode: ' + (env.ELECTRON_RUN_AS_NODE ?? 'unset') + ')' + (detail ? '\n' + detail : '')))
      }
      const result = stdout.slice(marker + 11).trim()
      resolve(['Success', label, stdout.slice(0, marker).trim(), stderr.trim(), result].filter(Boolean).join('\n').slice(-16000))
    })
    // Early runner exits close stdin; the callback reports the actual failure.
    child.stdin?.on('error', () => {}).end(input)
  })
}
