// Loaded by the DSH skill or explicitly requested through MCP status.
export const bridgeGuide = Object.freeze({
  runtime: 'Check status before relying on a shared runtime. Select the connection explicitly when several are live. Check daemon health separately from the SSH tunnel. After a mutation timeout inspect status and request metadata before retrying.',
  connection: 'For waiting, ask the user to run the printed load line in the intended idle CIW. For needs-trust, show the fingerprint and require explicit confirmation. Never replace a changed key automatically. If multiple instances match, ask the user to select a port and work directory; do not guess.',
  scripting: 'Describe the API before calling it. Batch related work in one Python script; use connect() to reuse the runtime and assign result for structured output. Prefer a reusable script path for repeated work. Use list_pdk(), search_pdk() and describe_pdk() for server-local PDKs.',
  watch: [
    'Submit a watch instead of polling. Use unique absolute logs. For simple transient monitoring use extractor="spectre" with runs; its ETA is estimated, not simulator-reported.',
    'If any stage uses Spectre, including a multi-step script, make the custom checker sample each active run log on every check. Inspect an actual bounded log tail first. Prefer Spectre-reported progress and remaining wall time; convert remaining durations to numeric etaSeconds. Never use CPU utilization as progress or simulated time as wall time.',
    'Print one JSON object as the last stdout line. Use details.phase for the current stage and details.runs for stable per-run names, state, numeric progress (0-100) and etaSeconds. Identify Spectre-reported versus estimated values in summary. Omit unknowns; never invent an ETA or carry stale values across restarts.',
    'Top-level progress and details.etaSeconds refer to the entire mission: include only when justified. Keep state running through later steps; 100% simulation progress is not proof of success. Verify completion or failure using actual receipts.',
    'Example: {"state":"running","summary":"Stage 2/3: transient 63%, Spectre reports 84 s remaining for tt","details":{"phase":"simulation","runs":[{"name":"tt","state":"running","progress":63,"etaSeconds":84}]}}',
    'Handle each brief before acknowledging it. A brief never authorizes server cancellation.',
  ].join(' '),
})
