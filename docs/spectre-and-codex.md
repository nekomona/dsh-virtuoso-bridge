# Watching Spectre and notifying Codex

## Spectre transient progress

Start the selected bridge runtime and launch the simulations first. Give each invocation a **fresh run directory**. Record the launch time as Unix epoch seconds or milliseconds in a single-line start file; write the integer exit code to a separate file only after Spectre exits. Keep the files on the bridge host, next to the Spectre text log. Do not reuse stale logs or receipts.

Submit this example with DSH's virtuoso_bridge_watch_submit or MCP's vbridge_task_submit, substituting your connection and absolute remote paths. A built-in extractor replaces, rather than accompanies, custom Python code or a checker path. Use the normal execution approval required by your session.


```json
{
  "kind": "wait_for_simulation",
  "connection": "example-connection",
  "extractor": "spectre",
  "workload": "rc-ladder-24.1-single",
  "runs": [
    {
      "name": "TT",
      "log": "/tmp/example/TT/run.log",
      "startFile": "/tmp/example/TT/start",
      "exitFile": "/tmp/example/TT/rc"
    }
  ]
}
```

- Use up to 16 distinct logs. The start and exit files are optional, but recommended: the start timestamp makes the estimate independent of approval delays and the exit receipt prevents early success. A nonzero exit or simulator error is a failure.
- The extractor recognizes the native Spectre 24.1 transient countdown. It measures progress from the marker sequence, **not** CPU usage. Unsupported or incomplete formats can yield indeterminate progress. At 100% the solver may still be finalizing; the zero-error completion banner and any configured exit receipt determine success.
- The overall percentage is the mean across parallel runs when measured. The task queue shows the latest estimated finish among active runs and the time left until then, even if only some runs have estimates. A run without an estimate may finish later. Expand **Runs** to see individual clocks. The extractor itself reports an aggregate ETA only when all runs have estimates. The estimate uses elapsed time and measured progress after at least two advances and 10% progress, or a measured slope without a start receipt. Stalls and restarts can suppress it.
- To enable historical startup estimates, set a stable workload label and stable run names. Only compare similar designs, simulator modes, thread counts and settings. The estimator needs three comparable successful retained watches on the same connection and sub-instance. A different workload label separates unlike runs. Adaptive timesteps and convergence can change actual duration considerably.

## DSH sessions and automatic goals

A rotating **VB** badge marks sessions with an active watch. To avoid repeated automatic goal turns during a long simulation, Virtuoso Bridge pauses automatic goal checks for the submitting session while its watches are active. This is on by default; clear **Pause automatic goal checks while monitoring tasks** under Virtuoso Bridge settings → **Defaults** and select **Save defaults** to turn it off.

The option applies to the submitting DSH session, not MCP watches or other sessions. Watch notifications can still arrive while other tasks are running. Automatic checks can resume after the last watch ends. If you restart DSH or reload the session, explicitly resume the goal to rearm it.

## Optional Codex delivery for MCP

Disabled by default. Use a dedicated MCP key with the core or extended profile and standard or admin scope. Select **+ Codex** to search the bridge host's PATH and save the first native `codex` (`codex.exe` on Windows). If no native executable is directly on PATH, the bridge checks standard npm installations beside Codex launchers for the platform-specific binary. It never runs the wrappers. Expand **Codex settings** to check or override the absolute path. Enable resume only if the watcher may start a follow-up turn.

Only give this key to trusted agents: the bridge validates UUID syntax but cannot verify ownership of a thread accessible to the host account. Previously pinned keys stay restricted until you switch to agent-provided UUIDs in Codex settings.

For each monitor you want to wake you, read `CODEX_THREAD_ID` in your own Codex environment and send it as `thread_id`. If unavailable, omit wake rather than guessing or using the MCP session ID. Example (replace the UUID):

    "wake": {"adapter":"codex", "thread_id":"12345678-1234-4234-8234-123456789012", "resume":true}

The key must authorize the requested resume mode. Omitting wake preserves normal MCP behavior. The caller cannot supply a command, executable or custom notification text. The queued message references the task, not its logs or checker output. A successful queue command does not guarantee that the daemon resumed the thread. Retrieve the brief through the client's negotiated MCP delivery method and acknowledge it with the matching lease after processing it. If the thread remains idle, check its queue and use the ordinary brief retrieval path rather than resubmitting a simulation.
