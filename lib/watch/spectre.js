/** Spectre transient monitoring: only validated file names reach the remote shell. */
function remoteFile(value, field) {
  if (typeof value !== 'string' || value.length > 1024 || !/^\/[a-zA-Z0-9_./@,:+=-]+$/.test(value) ||
      value.slice(1).split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(field + ' must be a safe absolute UNIX file path without spaces or traversal')
  }
  return value
}

function label(value, field, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\x00-\x1f\x7f\u2028\u2029]/.test(value)) {
    throw new Error(field + ' must be a nonempty, single-line string of at most ' + limit + ' characters')
  }
  return value.trim()
}

/** Drop all but the supported fields, including when regenerating a persisted checker. */
export function normalizeSpectre(input) {
  if (!Array.isArray(input?.runs) || !input.runs.length || input.runs.length > 16) {
    throw new Error('Spectre requires 1–16 runs')
  }
  const names = new Set()
  const logs = new Set()
  const runs = Array.from(input.runs, (run, index) => {
    const name = run?.name === undefined ? 'Run ' + (index + 1) : label(run.name, 'run name', 80)
    const log = remoteFile(run?.log, 'log')
    if (names.has(name) || logs.has(log)) throw new Error('Spectre run names and log paths must be unique')
    names.add(name)
    logs.add(log)
    const row = { name, log }
    for (const field of ['startFile', 'exitFile']) {
      if (run[field] !== undefined) row[field] = remoteFile(run[field], field)
    }
    return row
  })
  return input.workload === undefined ? { runs } : { runs, workload: label(input.workload, 'workload', 120) }
}

/** Configuration is data, never Python expressions. Only paths, not labels, enter shell commands. */
export function spectreCode(config) {
  const { runs } = normalizeSpectre(config)
  return 'import json\nconfigs = json.loads(' + JSON.stringify(JSON.stringify(runs)) + ')\n' + CHECKER
}

const CHECKER = String.raw`import re

client = connect()
markers = ''.join('......' + str(i) for i in range(9, -1, -1))
units = {'f': 1e-15, 'p': 1e-12, 'n': 1e-9, 'u': 1e-6, 'm': 1e-3, '': 1, 'k': 1e3}
seconds = r'([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([fpnumk]?)s\b'

def estimated_steps(section):
    span = re.search(r'time\s*=\s*\(\s*' + seconds + r'\s*->\s*' + seconds, section)
    step = re.search(r'(?m)^\s*maxstep\s*=\s*' + seconds, section)
    if span and step:
        elapsed = float(span[3]) * units[span[4]] - float(span[1]) * units[span[2]]
        dt = float(step[1]) * units[step[2]]
        if dt > 0 and 0 < elapsed / dt < 2**53:
            return max(1, round(elapsed / dt))

def native(row, section):
    steps = estimated_steps(section)
    if steps:
        row['estimatedSteps'] = steps
    # A partially written final line is normal. Reject arbitrary numeric lines and
    # malformed bars rather than estimating from simulator CPU percentages.
    _, anchor, summary = section.rpartition('Output and IC/nodeset summary:')
    if anchor:
        for line in summary.splitlines():
            text = line.strip()
            if text.startswith('Number of accepted'):
                break
            if text and markers.startswith(text):
                row['progress'] = round(100 * len(text) / len(markers), 1)
                break

def run_command(cfg):
    # Include each path once to bound command length. Receipt records precede the
    # log so a concurrently appended log cannot masquerade as an exit receipt.
    parts = []
    for field in ('startFile', 'exitFile'):
        parts.append('printf "receipt "')
        path = cfg.get(field)
        if path:
            parts.append('p=' + path)
            parts.append('if [ -f "$p" ]; then stat -c %Y "$p" | tr "\\n" " "; head -c 64 "$p" | tr "\\n" " "; fi')
        parts.append('echo')
    parts.append('p=' + cfg['log'])
    parts.append('if [ -f "$p" ]; then stat -c "%Y %i" "$p"; tail -c 65536 "$p" || exit 1; else echo missing; fi')
    return '; '.join(parts)

def read_outputs():
    import secrets
    # Random framing separates unterminated tails and detects truncation.
    marker = 'VB_END_' + secrets.token_hex(16)
    cmd = "/bin/sh -c '" + '; '.join(run_command(cfg) + '; printf ' + marker for cfg in configs) + "'"
    reply = client.run_shell_command(cmd)
    if getattr(reply, 'status', 'success') != 'success':
        raise RuntimeError('Spectre log read failed')
    frames = reply.output.split(marker)
    if len(frames) != len(configs) + 1 or frames[-1].strip():
        raise RuntimeError('Incomplete Spectre log response')
    return frames[:-1]

def read_run(cfg, output):
    records = output.split('\n', 3)
    if len(records) < 3:
        raise RuntimeError('Incomplete Spectre log response')
    if not all(record.startswith('receipt ') for record in records[:2]):
        raise RuntimeError('Invalid Spectre response framing')
    start, receipt, info = records[0][8:], records[1][8:], records[2]
    log = records[3] if len(records) == 4 else ''
    row = dict(name=cfg['name'], log=cfg['log'], state='running', phase='waiting')
    if 'startFile' in cfg:
        if not start.strip() or len(start.split()) == 1:
            return row
        if not re.fullmatch(r'\d+\s+\d{10}(?:\d{3})?\s*', start):
            raise ValueError('Invalid Spectre startFile: expected epoch seconds or milliseconds')
        epoch = start.split()[1]
        row['startedAt'] = int(epoch) * (1000 if len(epoch) == 10 else 1)
    earliest = row.get('startedAt', 0) // 1000
    rc = None
    if len(receipt.split()) > 1:
        if not re.fullmatch(r'\d+\s+-?\d{1,10}\s*', receipt):
            raise ValueError('Invalid Spectre exitFile: expected integer exit code')
        stamp, code = map(int, receipt.split())
        if stamp >= earliest:
            rc = code
            row.update(exitCode=rc, endedAt=max(stamp * 1000, row.get('startedAt', 0)))
    if info.strip() != 'missing':
        stamp, inode = info.split()
        if int(stamp) >= earliest:
            row['logId'] = inode
            row['phase'] = 'initializing'
        else:
            log = ''
    # Ignore bars and completion banners belonging to earlier analyses.
    headers = list(re.finditer(r'(?m)^[^\n:]{0,96}\bAnalysis[ \t]+[\x60\x27\x22]', log))
    section = log[headers[-1].start():] if headers else log
    if headers and section.lstrip().startswith('Transient Analysis'):
        row['phase'] = 'transient'
        native(row, section)
    elif headers:
        row['phase'] = 'analysis'
    banner = re.findall(r'(?im)^\s*spectre completes with (\d+) errors?\b', section)
    errors = int(banner[-1]) if banner else None
    fatal = re.search(r'(?im)^\s*spectre (?:terminated|terminates) prematurely due to fatal error', section)
    if rc or errors or fatal:
        row.update(state='failed', phase='failed')
    elif errors == 0 and (rc == 0 or 'exitFile' not in cfg):
        row.update(state='finished', phase='finished', progress=100)
    elif errors == 0 or rc == 0 or row.get('progress') == 100:
        row['phase'] = 'finalizing'
    if row['state'] != 'running' and 'logId' in row:
        # File modification and exit receipt timestamps use the remote clock.
        # The local watcher can sample long after the process has exited.
        row.setdefault('endedAt', max(int(stamp) * 1000, row.get('startedAt', 0)))
        # Ignore CPU, per-analysis elapsed and licensing times. The final
        # wall-clock summary may wrap or be repeated in redirected stdout.
        wall = list(re.finditer(r'(?i)elapsed\s+time\s+\(wall\s+clock\)\s*:\s*' + seconds, section))
        if not wall:
            wall = list(re.finditer(r'(?im)^\s*Time used:\s*CPU\s*=[^,]{1,100},\s*elapsed\s*=\s*' + seconds, section))
        if wall:
            duration = float(wall[-1][1]) * units[wall[-1][2]]
            if 0 <= duration <= row['endedAt'] / 1000:
                row['runtimeSeconds'] = duration
                row.setdefault('startedAt', row['endedAt'] - round(duration * 1000))
    return row

runs = [read_run(cfg, output) for cfg, output in zip(configs, read_outputs())]
states = {row['state'] for row in runs}
state = 'failed' if 'failed' in states else 'finished' if states == {'finished'} else 'running'
phases = {row['phase'] for row in runs if row['state'] == 'running'}
phase = state if state != 'running' else next(iter(phases)) if len(phases) == 1 else 'running'
summary = '; '.join(row['name'] + ': ' + row['phase'] + (' ' + str(row['progress']) + '%' if 'progress' in row else '') for row in runs)
status = dict(state=state, summary=summary, details=dict(phase=phase, runs=runs))
if all('progress' in row for row in runs):
    status['progress'] = round(sum(row['progress'] for row in runs) / len(runs), 1)
print(json.dumps(status))
`

function runFrom(sample, run) {
  const rows = sample?.status?.details?.runs
  return Array.isArray(rows) ? rows.find(row => row?.name === run.name && row.log === run.log) : undefined
}

/** History is opt-in. The workload identifies a comparable design, mode and settings. */
function historicalSeconds(task, run, history) {
  const workload = task.request?.spectre?.workload
  if (!workload) return
  const estimates = []
  for (const other of history) {
    if (other.id === task.id || other.connectionId !== task.connectionId ||
        (other.subInstanceId || '') !== (task.subInstanceId || '') ||
        other.request?.spectre?.workload !== workload) continue
    const last = other.samples?.at(-1)
    const rows = last?.status?.details?.runs
    if (last?.status?.state !== 'finished' || !Array.isArray(rows)) continue
    const match = rows.find(row => row?.name === run.name && row.state === 'finished')
    if (!match || !(match.startedAt > 0 || match.runtimeSeconds > 0)) continue
    // An earlier parallel run can finish well before the entire task does.
    const end = match.endedAt ?? other.samples.find(sample => runFrom(sample, match)?.state === 'finished')?.at
    const scale = run.estimatedSteps > 0 && match.estimatedSteps > 0 ? run.estimatedSteps / match.estimatedSteps : 1
    const estimate = (match.runtimeSeconds ?? (end - match.startedAt) / 1000) * scale
    if (Number.isFinite(estimate) && estimate > 0) estimates.push(estimate)
  }
  if (estimates.length < 3) return
  estimates.sort((a, b) => a - b)
  const middle = Math.floor(estimates.length / 2)
  return (estimates[middle] + estimates[estimates.length - 1 - middle]) / 2
}

function estimate(task, run, now, history) {
  if (run.state === 'finished') return 0
  if (run.state !== 'running' || run.phase === 'finalizing' || run.progress === 100) return
  const elapsed = run.startedAt > 0 && now > run.startedAt ? (now - run.startedAt) / 1000 : undefined
  const progress = run.progress
  const samples = task.samples ?? []
  let oldest = progress
  let since = now
  let advances = 0
  let flat = 0
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i]
    if (sample.at >= since) continue
    const prev = runFrom(sample, run)
    if (!prev || prev.state !== 'running') break
    if (prev.startedAt !== run.startedAt || prev.logId !== run.logId) {
      if (advances < 2) return
      break
    }
    if (!Number.isFinite(prev.progress) || !Number.isFinite(progress)) break
    if (prev.progress > oldest) {
      // A fresh marker sequence without a new launch timestamp is not comparable.
      if (advances < 2) return
      break
    }
    if (prev.progress < oldest) advances++
    else if (!advances && ++flat >= 2) return
    oldest = prev.progress
    since = sample.at
  }
  if (progress >= 10 && progress < 100 && advances >= 2) {
    if (elapsed !== undefined) return elapsed * (100 - progress) / progress
    if (progress - oldest >= 5) return (now - since) / 1000 * (100 - progress) / (progress - oldest)
  }
  if (elapsed !== undefined && (!run.phase || run.phase === 'transient' || run.phase === 'initializing')) {
    const total = historicalSeconds(task, run, history)
    if (total > elapsed) return total - elapsed
  }
}

/** A parallel wall clock spans staggered launches, not the sum of CPU times. */
export function parallelTiming(runs) {
  if (!runs?.length) return {}
  const result = {}
  if (runs.every(run => run.startedAt > 0)) result.startedAt = Math.min(...runs.map(run => run.startedAt))
  if (runs.some(run => run.state === 'running')) return result
  if (runs.every(run => run.endedAt > 0)) result.endedAt = Math.max(...runs.map(run => run.endedAt))
  if (runs.every(run => Number.isFinite(run.runtimeSeconds) && run.runtimeSeconds >= 0)) {
    result.runtimeSeconds = Math.max(...runs.map(run => run.runtimeSeconds +
      (result.startedAt ? (run.startedAt - result.startedAt) / 1000 : 0)))
  }
  return result
}

/** Mutate only the incoming sample. A parallel ETA is unknown if any running job lacks an estimate. */
export function enrichSpectre(task, status, now = Date.now(), history = []) {
  const runs = status?.details?.runs
  if (!Array.isArray(runs) || !runs.length) return status
  delete status.details.etaSeconds
  Object.assign(status.details, parallelTiming(runs))
  for (const run of runs) {
    delete run.etaSeconds
    const seconds = estimate(task, run, now, history)
    if (Number.isFinite(seconds) && seconds >= 0) run.etaSeconds = Math.ceil(seconds)
  }
  if (runs.every(run => Number.isFinite(run.etaSeconds))) {
    status.details.etaSeconds = Math.max(...runs.map(run => run.etaSeconds))
  }
  return status
}
