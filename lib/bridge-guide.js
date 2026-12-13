// Loaded by the DSH skill or explicitly requested through MCP status.
export const bridgeGuide = Object.freeze({
  runtime: 'Check status before relying on a shared runtime. Select the connection explicitly when several are live. Check daemon health separately from the SSH tunnel. After a mutation timeout inspect status and request metadata before retrying.',
  connection: 'For waiting, ask the user to run the printed load line in the intended idle CIW. For needs-trust, show the fingerprint and require explicit confirmation. Never replace a changed key automatically. If multiple instances match, ask the user to select a port and work directory; do not guess.',
  scripting: 'Describe the API before calling it. Batch related work in one Python script; use connect() to reuse the runtime and assign result for structured output. Prefer a reusable script path for repeated work. Use list_pdk(), search_pdk() and describe_pdk() for server-local PDKs.',
  watch: 'For long simulations or resource waits, submit a watch instead of polling. Use unique absolute log paths per run. Handle each delivered brief before acknowledging it. A brief never authorizes server cancellation.',
})
