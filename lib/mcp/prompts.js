/** Static MCP prompt templates for common bridge workflows. */

const PROMPTS = [
  {
    name: 'schematic-bringup',
    description: 'Bring up one schematic: check, inspect diagnostics, capture visual context.',
    arguments: [{ name: 'lib', required: true }, { name: 'cell', required: true }],
  },
  {
    name: 'spectre-run',
    description: 'Run one Spectre netlist and read its waveform statistics.',
    arguments: [{ name: 'netlist', required: true }, { name: 'mode', required: false }],
  },
  {
    name: 'maestro-long-run',
    description: 'Run Maestro through the bridge API, poll with a script job, and read only confirmed results.',
    arguments: [{ name: 'session', required: true }],
  },
  {
    name: 'connection-bringup',
    description: 'Bring up a saved connection: host key, human trust, start, status.',
    arguments: [{ name: 'connection', required: true }],
  },
  {
    name: 'simulation-watch',
    description: 'Submit a long-horizon simulation watch and wait for its brief instead of polling in a loop.',
    arguments: [{ name: 'connection', required: false }],
  },
]

export function promptDefinitions() {
  return PROMPTS
}

export function getPrompt(name, args) {
  const values = args || {}
  if (name === 'schematic-bringup') {
    const lib = values.lib || '?'
    const cell = values.cell || '?'
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Bring up " + lib + "/" + cell + ":\n" +
        "1. Call vbridge_status and start the runtime if it is stopped.\n" +
        "2. Call vbridge_check_schematic with lib=" + lib + " and cell=" + cell + ".\n" +
        "3. Read the diagnostics; fix PDK callbacks or missing pins before retrying.\n" +
        "4. Optional: call vbridge_screenshot for visual context; a screenshot is not an electrical check." } }],
    }
  }
  if (name === 'spectre-run') {
    const netlist = values.netlist || 'tb.scs'
    const mode = values.mode || 'ax'
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Run " + netlist + " in " + mode + " mode:\n" +
        "1. Call vbridge_simulate with netlist=" + netlist + " and mode=" + mode + ".\n" +
        "2. Keep save=selected with a small signal list.\n" +
        "3. Call vbridge_read_waveform for the signals you need; do not treat the chart as pass/fail." } }],
    }
  }
  if (name === 'maestro-long-run') {
    const session = values.session || '?'
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Run Maestro session " + session + ":\n" +
        "1. Call vbridge_api_call target=client.maestro method=run_and_wait with session=" + session + ".\n" +
        "2. If it is still running, use vbridge_script_run with a polling loop and return the history.\n" +
        "3. Read results only after the completion status is done; preserve the request metadata if the outcome is unknown.\n" +
        "4. Do not create a separate MCP-side job runner." } }],
    }
  }
  if (name === 'connection-bringup') {
    const connection = values.connection || '?'
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Bring up connection " + connection + ":\n" +
        "1. Call vbridge_host_key and show the fingerprints to the user.\n" +
        "2. Only after explicit confirmation, call vbridge_trust_host with that fingerprint.\n" +
        "3. Call vbridge_start, then vbridge_status. If it reports waiting, run the printed load line in the CIW.\n" +
        "4. If it reports needs-trust, stop and ask the user." } }],
    }
  }
  if (name === 'simulation-watch') {
    const connection = values.connection ? ' on connection ' + values.connection : ''
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Watch a long simulation" + connection + " instead of polling it:\n" +
        "1. Write a Python checker whose last stdout line is one JSON object: {\"state\": \"running\"|\"finished\"|\"failed\"|\"unknown\", \"summary\": \"...\"}. " +
        "Pass it to vbridge_task_submit kind=wait_for_simulation as code or as an absolute path; the checker is test-run at submit and a rejected checker stores nothing.\n" +
        "2. If submit reports the task is already satisfied, act on the brief it returns.\n" +
        "3. Otherwise hold vbridge_task_wait until it returns a brief. A timeout means no brief has arrived yet, so call it again; vbridge_task_briefs claims a brief that is already waiting.\n" +
        "4. Read the brief, do the work it asks for, then call vbridge_task_ack with the brief id and the lease id. A brief never authorizes cancelling anything on the server." } }],
    }
  }
  throw new Error('unknown prompt: ' + name)
}
