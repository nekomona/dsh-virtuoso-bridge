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
        "1. Call vb_status and start the runtime if it is stopped.\n" +
        "2. Call vb_check_schematic with lib=" + lib + " and cell=" + cell + ".\n" +
        "3. Read the diagnostics; fix PDK callbacks or missing pins before retrying.\n" +
        "4. Optional: call vb_screenshot for visual context; a screenshot is not an electrical check." } }],
    }
  }
  if (name === 'spectre-run') {
    const netlist = values.netlist || 'tb.scs'
    const mode = values.mode || 'ax'
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Run " + netlist + " in " + mode + " mode:\n" +
        "1. Call vb_simulate with netlist=" + netlist + " and mode=" + mode + ".\n" +
        "2. Keep save=selected with a small signal list.\n" +
        "3. Call vb_read_waveform for the signals you need; do not treat the chart as pass/fail." } }],
    }
  }
  if (name === 'maestro-long-run') {
    const session = values.session || '?'
    return {
      description: name,
      messages: [{ role: 'user', content: { type: 'text', text:
        "Run Maestro session " + session + ":\n" +
        "1. Call vb_api_call target=client.maestro method=run_and_wait with session=" + session + ".\n" +
        "2. If it is still running, use vb_script_run with a polling loop and return the history.\n" +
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
        "1. Call vb_host_key and show the fingerprints to the user.\n" +
        "2. Only after explicit confirmation, call vb_trust_host with that fingerprint.\n" +
        "3. Call vb_start, then vb_status. If it reports waiting, run the printed load line in the CIW.\n" +
        "4. If it reports needs-trust, stop and ask the user." } }],
    }
  }
  throw new Error('unknown prompt: ' + name)
}
