# Virtuoso Bridge agent workflows

These recipes use APIs already shipped in virtuoso-bridge-lite. Do not add a
plugin-side Maestro runner, job store, dialog manager, history manager or point
counter. The plugin exposes the bridge; the bridge owns the logic.

The one thing the plugin does own is **waiting**: the task watcher samples on
its own timer and hands the session a brief when a criterion is met. Use it
instead of a polling loop or a watcher script of your own — see
[Waiting for a long run](#waiting-for-a-long-run-submit-a-watch).

## Waiting for a long run: submit a watch

A watch task lives in the plugin's durable per-connection ledger, so it outlives
the tool call, the turn, the session and a Host restart. The plugin dispatches
no simulation and submits nothing; it only samples and produces exactly one
brief per criterion.

Submit with the DSH tool (the MCP tools `vbridge_task_*` are the same ledger):

```text
virtuoso_bridge_watch_submit kind=wait_for_simulation label="run-001" path="check_run.py" connect=true pollIntervalMs=60000
```

`path` may be inline `code` instead; a relative path resolves against the
Session working directory, so it names the file the ordinary file tools just
wrote. Pass `connect=true` only when the checker needs the bridge client.

For `wait_for_simulation` you supply a **checker**: Python run in the bridge
venv with the same helpers as a script job. Its last stdout line must be one
JSON object.

```python
import json

# Inspect the run with an existing bridge API — read its signature first — and
# reduce the answer to one of running | finished | failed | unknown.
observed = ...

state = "running"
print(json.dumps({"state": state, "summary": "<one line the agent can act on>"}))
```

`progress` (number or string) and `details` are optional; everything the
contract does not allow is a rejection, not a sample error.

- Submit **test-runs the checker once**. A contract violation, a non-zero exit
  or a timeout is rejected with the output tail and nothing is stored.
- A checker that already reports a terminal state creates the task and its
  brief immediately; a running checker creates the task and the answer says it
  is being watched, with its interval and next sample.
- `criteria` may narrow the wake to `finished` or `failed`; it cannot add one.
- `connect: true` only when the checker needs the bridge client; that requires
  a running runtime, and a watch whose runtime stays gone for three intervals
  goes stale.
- After a successful submit, **end the turn**. The plugin wakes the session
  with the brief; do not poll for it.

`wait_for_resource` watches one server metric instead: `predicate` is
`{metric, path, op, value}` over `load1`, `load5`, `memFreeBytes`,
`diskFreeBytes`, `diskFreeRatio` or `quotaState`, and the brief fires once the
predicate has held for `requiredConsecutive` samples (default 2).

### Reading a brief

A brief is history-free and ends with one fixed resume instruction, so a
session that lost its context still acts correctly.

1. Read the body: it names the task, the connection, the criterion and the
   observed sample.
2. Do the work it asks for. **A brief carries no credentials and never
   authorizes cancelling anything on the server.**
3. Ack it: `virtuoso_bridge_watch_ack brief=<brief id> lease=<lease id>`.

If a wake was missed, claim what is waiting instead of resubmitting:

```text
virtuoso_bridge_watch_briefs
virtuoso_bridge_watch_status task=<task id>
```

- Claiming leases a brief (5 minutes by default), so a second claimer cannot
  take it; an expired lease returns it to `pending` and counts one attempt.
- After three failed attempts the brief becomes `undelivered` and stays
  visible. Nothing is auto-cancelled because delivery failed.
- `virtuoso_bridge_watch_sweep` runs the stale check now; a stale task keeps
  its last sample, its reason and its pending briefs.
- `virtuoso_bridge_watch_notify action=run` hands the still-pending briefs to
  the out-of-band notifier an administrator configured. The notifier itself is
  configured only through the admin-scoped MCP tool `vbridge_task_notify`.

## Long Maestro run: submit once, observe durably

Use `MaestroJobManager` instead of a blocking `run_and_wait` when the run may
outlive a tool call or the daemon may restart.

```python
from virtuoso_bridge.virtuoso.maestro.jobs import MaestroJobManager

mgr = MaestroJobManager.from_client(client)
job = mgr.submit(session="mySession", run_id="run-001", timeout=180)

status = mgr.status(job)          # poll this; it is persisted locally/remotely
print(status)
print(mgr.log(job, lines=80))
```

- `submit` preflights the dialog guard and records an unknown outcome instead
  of submitting twice.
- After a reconnect or daemon restart, `mgr.list()` / `mgr.load(run_id)` and
  `mgr.reconcile(job)` re-establish observation before any retry.
- There is no job-cancel method in this API; do not invent one.
- Save dirty setup before submitting:
  `client.maestro.save_setup(lib, cell, session=session)`.

Read the exact signatures from the installed package; do not guess them.

## Dialog inspection and answer

Inspection and guard are existing APIs:

```python
report = client.dialogs.inspect(pid=client.remote_virtuoso_pid)
report = client.dialogs.enable_guard(pid=client.remote_virtuoso_pid,
                                     protect_inflight=True)
ticket = client.dialogs.prepare_close(
    report.dialogs[0].window_id,
    expected_title=report.dialogs[0].title,
)
```

`client.dialogs.close()` sends the window-manager close action. It is **not** a
way to press Yes/No on a question dialog.

For an explicitly authorized Yes/No/OK action, use the existing X11 helper:

```python
from virtuoso_bridge.virtuoso import x11

results = x11.dismiss_window(
    client.ssh_runner,
    "<remote-user>",
    window_id,
    action="alt-y",          # alt-y, alt-n, alt-o, enter, escape
    display=":0",
    pid=client.remote_virtuoso_pid,
)
print(results)               # closure_confirmed / still_mapped
```

Rules:

1. Inspect read-only first.
2. Show the preview and ask the user before an ambiguous dialog.
3. Never answer a simulation-start/save dialog without authorization.
4. Verify closure; do not repeat input when the result is uncertain.

The plugin predeploys and verifies the X11 helper when a remote runtime starts.
If it is missing later, call the existing `x11.dismiss_window` API; its helper
upload is part of virtuoso-bridge, not a new plugin function.

## History and setup conflicts

- `EXPLORER-2406` means the requested history name already exists. Do not
  resubmit blindly. Inspect the existing history, then use the existing
  `get_history` / `lock_history` / `unlock_history` / `set_history_lock` APIs,
  or an explicit SKILL rename, before starting a new run.
- `MaestroMonteCarloError: unsaved or unknown setup changes`: call the existing
  `client.maestro.save_setup(...)`, then retry the configuration.
- A locked history may cause the next ADE Explorer run to reuse its name.
  Unlock or rename only after confirming the old results are safe.

## Large runs and job policy

- A `warnWhenSimsExceed` question is Cadence policy, not a bridge failure.
  Inspect the dialog and ask the user before answering.
- For parallel execution, use the existing Maestro job-policy APIs
  (`maeGetJobPolicy` / `maeSetJobPolicy`) or `client.maestro.set_job_policy`;
  do not add a plugin scheduler.
- Confirm the actual point count and host capacity before a large run.

## Script source: inline code or a file you can edit

`virtuoso_bridge_script` action `"run"` takes exactly one source, inline `code`
or `path` to a Python file. Use whichever fits the call; jobs are independent,
so there is no fixed scratch script. A file is the more reusable option when the
work will be revisited or grow: a relative `path` resolves against the Session
working directory, so it names the file the ordinary file tools just wrote.

1. Write `batch.py` in the workspace with the normal file tool.
2. Run it with `path: "batch.py"`. Protected sessions read the file inside a fresh sandbox. Collect a DSH job with `job_output` and cancel it with `job_kill`. Full access bridge jobs copy the file into a job directory. For a workspace-write bridge request, use inline code instead; see the [script permission guide](plugin-guide.md#virtuoso_bridge_script).
3. Edit the file after a failure or a measurement, then run it again; the next
   run reads the edited body.

When the script will be revisited, this loop is usually cheaper than resending
the body: the code stays reviewable in the workspace, and an edit does not
resend the whole script. Inline code remains the simpler choice for a one-off
probe.

## Connection startup: host keys, deployment and older daemons

Read the runtime state instead of guessing from a single log line:

1. `virtuoso_bridge_runtime` action `"status"` reports `stage`, `daemon`,
   `daemonProbe`, `setupHint`, `attach` and `error`. `"waiting"` means SSH login and
   the tunnel succeeded but nothing answers the bridge on the configured daemon
   port; the CIW still has to load the prepared setup. A fixed-port start first
   probes that port: a signed existing daemon is attached (no deployment and no
   CIW load), and `attach.attached` records it.
2. A host normally offers several key types (ed25519, ecdsa, rsa) and
   known_hosts usually contains only some of them. A key type that is simply
   absent is treated as untrusted, not as a changed key, and a host with at
   least one trusted type starts normally: SSH is pinned to the trusted types
   in the generated config. Only a *different key of the same type* is a
   conflict, and that must be reviewed and removed from known_hosts by the
   user (`ssh-keygen -R <host>`); it is never replaced automatically. The
   reported fingerprint belongs to the resolved `HostName`/`Port` (and
   `HostKeyAlias` when set), not to the saved alias at port 22; each listed
   fingerprint names its host, and a jump-host key is marked separately.
3. An older daemon (for example an old mission bundle whose bridge listens on
   another port) is not reused. The plugin's `daemonProbe` reports
   `no-listener` or `legacy`, and the error hint gives the remedy: run
   `deploy_daemon`, then load the returned `load("...")` line in the intended
   idle CIW and start again. A reconnect or plain restart does not deploy
   files or reload the setup.
4. Deployment runs over SSH and can take longer than the dashboard's short
   status-poll budget. The dashboard gives long actions their own timeout and
   keeps the printed setup path/load line visible; do not retry a deploy just
   because a browser request timed out. A deploy error carries `errorCode`,
   `path` and `hint` (for example a missing scratch root under the home is
   created automatically, while a missing path elsewhere names the required
   `mkdir -p -m 700`). `test_connection` reports SSH, remote Python, scratch root
   and daemon checks even when no runtime is running.
- `load: can't access file - ~/...` at the first IL load means a `~`-prefixed
  path reached Virtuoso: `load()` does not expand `~`. The remedy is an absolute
  `remoteScratchRoot` on the remote account, or leave `~/` and let the plugin
  resolve it; deployment and client/IL uploads never pass `~` to `load()`.

## CIW diagnostics after a call

`virtuoso_bridge_api` `call` results and settled `virtuoso_bridge_script` jobs
carry a compact CIW block when the CIW printed something while the call ran:

```text
--- CIW: 1 warning, 1 error, 1 output line (41 other lines) ---
*WARNING* (DB-270212): dbOpenCellViewByType: ...
CDF: An error occurred when evaluating callback.
```

Read that block before guessing why a call "succeeded but did nothing": CDF
callback failures, `*WARNING*` lines and SKILL `*Error*` text land there, not
in the returned value.

- The block is best effort. Its absence is not proof the CIW was quiet (a local
  Windows Virtuoso, a missing `/proc` or a busy lane all skip capture), and
  capture never fails the call.
- The CIW is shared with the human and with other tools, so a captured line may
  not belong to this call. Use it to find the cause, not as evidence about the
  result.
- Warnings are force-flushed out of the SKILL warning port and the block is read
  from the session `CDS.log`; the transcript writer batches text, so a line can
  arrive one call late. A failed call and a settled script job wait briefly
  before reading; a quiet CIW usually delivers in the same answer.
- Unchecking **Report CIW warnings/errors with results** (`ciwReport`) turns
  capture off for API calls and script jobs.

When the block is missing or too late, read the CIW explicitly: force the
warning port out, then tail the newest session log.

```python
client.execute_skill('warn("") getWarn()')
log = client.run_shell_command(
    'set log = `ls -t ~/CDS.log* | head -1` ; tail -n 40 "$log"')
print(log.output)
```

`run_shell_command` runs csh in the Virtuoso process environment, so `.output`
is that command's stdout and stderr. Do not use it in a loop for every call;
the automatic block is the cheap path.

## Failure rules

- A socket error / daemon drop means the outcome is **unknown**, not failed.
  Use `MaestroJobManager` status/reconcile and host-side history inspection;
  never resubmit automatically.
- A modal dialog can block SKILL while the simulation itself is still running.
  Inspect dialogs out of band with X11; do not restart the daemon or resubmit
  just because a SKILL poll timed out.
- Prefer existing structured APIs over package-source introspection or raw
  shell guesses.
- A brief is a notification, not an authorization. It never carries credentials
  and never authorizes cancelling, deleting or resubmitting anything on the
  server.
- A watch that has not produced a brief is not a failed watch. Read
  `virtuoso_bridge_watch_status` and its recent samples before deciding; a
  long-poll timeout only means no brief has arrived yet.
- A missed wake or an `undelivered` brief is not a reason to rerun the work.
  Claim the pending brief first, then act on it.
