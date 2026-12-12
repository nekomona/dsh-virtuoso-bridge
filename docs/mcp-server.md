# MCP server

The plugin exposes its managed Virtuoso Bridge as a local **Streamable HTTP**
MCP server. Other local agents (Claude Code, Codex CLI, Cursor, a second DSH
profile) use the same tunnel, daemon, venv and script workers as DSH; there is
no second runtime to configure.

## Enable it

1. Open **Virtuoso Bridge** in the left sidebar.
2. Scroll to **MCP server**.
3. Press **Enable**.
4. Choose a **tool profile** and an **authorization scope**.
5. Press **Create / rotate token** and copy the token and client configuration
   while they are shown. The token is stored hashed and cannot be shown again.

The same card lists active sessions with **Close** and **Close all**;
**Revoke token** invalidates the token and every session.

Two switches in the configuration panel change what an agent sees:

| Switch | Effect |
| --- | --- |
| **Task watcher** (its own card) | Turns the whole watch feature off or on, live. Off closes the ledger, stops every sample timer and hides all nine watch tools from `tools/list` and from the DSH tools. |
| **Also offer the stock MCP tool names** (MCP card) | On by default. Off removes the ten verbs that exist only to mirror the upstream MCP server's tool list. |

The endpoint is:

```text
http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp
```

The port is the DSH web GUI port. It is shown on the MCP server card; copy the
client configuration again if the port changes.

## Client configuration

```json
{
  "mcpServers": {
    "vb-dsh": {
      "type": "http",
      "url": "http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Only Streamable HTTP is supported. A client that cannot send a bearer header
cannot use this endpoint.

## Profiles and scopes

The **profile** controls which tools exist. The **scope** controls what the
token may do. A tool is listed only when both allow it.

| Profile | Tools | Use |
| --- | --- | --- |
| `readonly` | 11 inspection tools | dashboards, reviewers |
| `core` (default) | 35 tools: inspection, lifecycle, setup, execution, watch tasks | coding agents |
| `extended` | 46 tools: core + 11 domain verbs | schematic/layout/Spectre work |

| Scope | May do |
| --- | --- |
| `readOnly` (default) | Inspect state, connections, scripts, setup and watch tasks; claim and ack briefs; read resources |
| `standard` | Start/stop the runtime, run SKILL/Python, call the API, submit and cancel watch tasks |
| `admin` | Everything above plus connections, host trust, install, cache changes, the stale sweep and the out-of-band notifier |

The default is `readOnly`. `standard` grants code execution in the bridge
venv and SKILL in the CIW.

Ten of the eleven extended verbs exist only so this server answers the tool
names the upstream MCP server exposes. With **Also offer the stock MCP tool
names** switched off, `extended` lists 36 tools instead of 46 and every
profile below `extended` is unchanged; a hidden verb answers `-32602` and says
the switch is off.

## Tools

Inspection: `vb_status`, `vb_connections`, `vb_instances`,
`vb_host_key`, `vb_ping`, `vb_test_connection`,
`vb_setup_status`, `vb_setup_diagnose`, `vb_script_status`,
`vb_script_list`, `vb_api_describe`.

Lifecycle and execution: `vb_start`, `vb_stop`, `vb_restart`,
`vb_select_instance`, `vb_deploy_daemon`, `vb_evaluate`,
`vb_api_call`, `vb_script_run`, `vb_script_cancel`.

Configuration: `vb_trust_host`, `vb_save_connection`,
`vb_delete_connection`, `vb_setup_install`, `vb_setup_configure`,
`vb_clear_cache`.

Watch tasks: `vb_task_submit`, `vb_task_list`, `vb_task_status`,
`vb_task_cancel`, `vb_task_briefs`, `vb_task_wait`, `vb_task_ack`,
`vb_task_sweep`, and the admin-only `vb_task_notify`.

Extended domain verbs: `vb_list_libraries`, `vb_list_cells`,
`vb_check_schematic`, `vb_screenshot`, `vb_simulate`,
`vb_read_waveform`, `vb_search_docs`, `vb_lookup_skill`,
`vb_describe_skill`, `vb_load_file`, `vb_ciw`. All but `vb_ciw` are the
stock-list verbs the parity switch controls.

`vb_api_call` reaches any public bridge Python method; `vb_script_run` runs
batched Python with `connect()`, `emit()` and the PDK helpers
(`list_pdk()`, `search_pdk()`, `describe_pdk()`).

## Watch tasks

A **watch task** is a long-horizon request the plugin keeps sampling on its own
timer. The plugin dispatches no simulation and submits nothing: it polls, and
produces one **brief** when a criterion is met. The task lives in a durable
per-connection ledger, so it outlives the session, the client and a Host
restart; an MCP client only submits, inspects, claims and acks.

The **Task watcher** card switches the feature off and on live. While it is
off the ledger is closed, no sample timer runs and no watch tool is offered;
switching it on reopens the tasks that are still in the ledger.

Two kinds exist:

| Kind | What is sampled | Criterion |
| --- | --- | --- |
| `wait_for_resource` | one server metric from a read-only probe | `resource-met`, after the predicate holds for N consecutive samples |
| `wait_for_simulation` | a Python checker you supply | `finished` or `failed`, as reported by the checker |

`vb_task_submit` arguments: `kind` (required), `connection`, `sub_instance`,
`label`, `poll_interval_ms` (10 s to 1 h, default 60 s), and per kind
`predicate` plus `required_consecutive` (1 to 10, default 2), or `code` xor an
absolute `path`, `criteria`, `timeout_sec` and `connect`. Over MCP a checker
`path` must be absolute.

A resource predicate is `{metric, path, op, value}` with `metric` in `load1`,
`load5`, `memFreeBytes`, `diskFreeBytes`, `diskFreeRatio`, `quotaState` and
`op` in `>=`, `>`, `<=`, `<`, `==`. The disk metrics need an absolute `path`;
`quotaState` is text and only supports `==`. A metric the server does not
report never satisfies a watch.

A simulation checker runs in the bridge venv with the same helpers as a script
job. Its **last stdout line** must be one JSON object:

```json
{"state": "running", "summary": "3 of 8 points done", "progress": 0.4}
```

`state` is one of `running`, `finished`, `failed`, `unknown`; `summary` is
required; `progress` and `details` are optional. Anything else is a contract
violation. Submit **test-runs the checker once**: a violation, a non-zero exit
or a timeout is returned as `FAILED: …` with the output tail and **nothing is
stored**; a checker that already reports a terminal state creates the task and
its brief at once; a running checker creates the task and the answer says it is
being watched.

### Waiting for a brief

- `vb_task_wait` long-polls one connection (default 60 s, maximum 300 s) and
  returns as soon as a brief exists, already claimed with its lease. A timeout
  means **no brief yet**, not that the watch failed: the task keeps sampling, so
  call it again.
- `vb_task_briefs` claims the briefs that are already waiting; `task` narrows
  it to one task. Claiming leases a brief (default 5 minutes, maximum 1 hour) so
  a second claimer cannot take it.
- `vb_task_ack` acks a claimed brief with the `brief` and `lease` ids the claim
  returned. Acking is idempotent and is the only transition to `delivered`.
- An expired lease returns the brief to `pending` and counts one attempt; at
  three attempts the brief becomes `undelivered` and stays visible.

A session is offered only one of the three retrieval methods; see
[One delivery method per session](#one-delivery-method-per-session).

Read the brief, do the work it asks for, then ack it. **A brief carries no
credentials and never authorizes cancelling anything on the server.**

### Task and brief states

Task states: `watching`, `satisfied` (a brief exists), `delivered` (a brief was
acked), `undelivered` (the retry cap was reached), `error` (three consecutive
sample failures; the last good sample is kept), `stale`, `cancelled`. A task
never returns to `watching` after `satisfied`: one criterion, one brief.

Brief states: `pending`, `leased`, `acked`, `undelivered`.

`vb_task_sweep` (admin) runs the stale check now and trims the ledger:

| Stale reason | Condition |
| --- | --- |
| `connection-missing` | the connection row is gone |
| `connection-disabled` | the connection is disabled |
| `runtime-gone` | a checker that needs the bridge client found no runtime for three intervals |
| `checker-missing` | the checker file is no longer readable |
| `overdue` | the next sample is later than three intervals, and never sooner than 15 minutes |

A stale task stops sampling, keeps its last sample, its reason and its pending
briefs. The sweep also trims sample rings and delivery records and removes
terminal tasks past the 7-day retention; it never removes a pending brief.

### Limits

| Call | Limit |
| --- | --- |
| `vb_task_submit` | 6 per minute |
| `vb_task_cancel` | 12 per minute |
| `vb_task_wait` | 30 per minute, at most 4 concurrent waiters per token |
| `vb_task_briefs`, `vb_task_ack` | 60 per minute |
| `vb_task_sweep` | 2 per minute |
| `vb_task_notify` | 6 per minute |

## One delivery method per session

A watch result can be read three ways, and an agent must never see two tools
doing the same job. `initialize` detects the one method the client can use and
the session keeps it for its lifetime; a second `initialize` renegotiates.

| Mode | Detected when | The session reads a brief with | Not offered |
| --- | --- | --- | --- |
| `handles` | the negotiated version is `2025-11-25` **and** the client declares `capabilities.tasks` | `tasks/result` on a task-augmented `vb_task_submit` | `vb_task_wait`, `vb_task_briefs` |
| `wait` | anything else | `vb_task_wait` | `vb_task_briefs` |
| `pull` | only when `mcp.delivery` is set to `pull` | `vb_task_briefs` | `vb_task_wait` |

`vb_task_submit`, `vb_task_ack` and the other watch tools stay in every mode:
a handle claims a brief but never acks it, so the ack remains a tool.

- `tools/list` offers only the chosen method, and calling another one answers
  `-32602` naming the method this session uses.
- A `handles` session must augment the submit: `tools/list` marks it
  `execution.taskSupport: "required"` and a plain submit is refused, because a
  plain submit would leave the brief unreachable in that session.
- `tasks/*` answers `-32601` and the notification stream answers `503` in a
  session that does not use handles.
- `capabilities.tasks` is advertised only to a `handles` session, and only
  while a watcher exists.
- The instructions returned by `initialize` describe the detected method, and
  the settings card shows it next to every session.
- `mcp.delivery` in the settings file overrides detection (`auto`, `handles`,
  `wait`, `pull`); the default is `auto`.

## Task handles

`vb_task_submit` is the one call whose result arrives later, so it is the one
tool that supports the **tasks extension** of protocol `2025-11-25`. A session
that `initialize` detected as `handles` is advertised
`tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } }` while a
task watcher exists, and `tools/list` marks `vb_task_submit` with
`execution.taskSupport: "required"`.

Send `params.task` with a `tools/call` for `vb_task_submit` (optionally with a
`ttl`):

```json
{"jsonrpc": "2.0", "id": 1, "method": "tools/call",
 "params": {"name": "vb_task_submit", "arguments": {"kind": "wait_for_resource"},
            "task": {"ttl": 3600000}}}
```

The call answers at once with a handle instead of the result:

```json
{"task": {"taskId": "task_…", "status": "working", "createdAt": "…",
          "lastUpdatedAt": "…", "ttl": 3600000}}
```

| Method | Behavior |
| --- | --- |
| `tasks/get` | Current status of one handle |
| `tasks/result` | Blocks until the watch is terminal (at most 5 minutes), then returns the original call's result; for a completed watch it claims the brief |
| `tasks/cancel` | Cancels the watch behind the handle; refuses a handle that is no longer `working` |
| `tasks/list` | The handles this token created, newest first, paginated |

- Statuses: `working` while the watch samples, `completed` once a brief exists
  (including when its delivery failed — the result is still retrievable),
  `cancelled`, `failed` for an `error` or `stale` task. A completed view carries
  `pollInterval` while working and a `statusMessage` throughout.
- `tasks/result` on a still-working handle returns a `-32000` error with
  `retryAfterMs` instead of blocking forever; poll `tasks/get` or call again.
- Every task response carries `_meta["io.modelcontextprotocol/related-task"]`.
- A handle belongs to the token that created it. An unknown id and another
  token's id answer identically, so a task id cannot be probed. Rotating or
  revoking the token, or disabling MCP, drops every handle; the ledger task and
  its brief are unaffected and become claimable again.
- The handle TTL defaults to 24 hours and is capped at 7 days.

## Notification stream

A client that can hold a stream open does not need to poll:

```text
GET /__dsh/virtuoso-bridge/mcp
Accept: text/event-stream
Mcp-Session-Id: <session id>
Authorization: Bearer <token>
```

The stream carries `notifications/tasks/status` for the handles of that token,
and only when a status or status message actually changed. Loopback and token
checks apply exactly as they do to `POST`; at most 4 streams are held per token.

| Response | Cause |
| --- | --- |
| 406 | `Accept: text/event-stream` is missing |
| 400 | the `Mcp-Session-Id` header is missing |
| 404 | the session is unknown or expired |
| 503 | the task watcher is unavailable, or this session does not use task handles |
| 429 | more than four streams for this token |

The stream is an accelerator. The ledger plus `vb_task_briefs` /
`vb_task_wait` remains the baseline and needs no stream at all.

## Out-of-band notifier

When no session can be woken, a brief can also reach a program an administrator
configured. `vb_task_notify` is **admin-only**; the DSH tool
`virtuoso_bridge_watch_notify` can show and run it but never configure it,
because configuring it starts a program on this machine.

| Action | Effect |
| --- | --- |
| `show` | Reports whether a notifier is stored, and why it cannot be used |
| `configure` | Stores `argv`, `mode`, `file`, `timeout_sec`; `enabled: false` removes it |
| `run` | Delivers the briefs still pending on one connection, or on every ledger |

The contract is deliberately narrow:

- `argv` is an array of strings whose first element is the **absolute path of
  the executable**; nothing is ever joined into a command line and no shell is
  used.
- `mode` is `stdin` (default): the brief is written to the process stdin, or
  `file`: the brief is written to that absolute path and only the path is
  appended to `argv`. **The brief body never appears on the command line.**
- `timeout_sec` is 1 to 120 seconds, default 15.

The program receives one JSON object:

```json
{"channel": "notifier.argv", "connectionId": "conn_…", "taskId": "task_…",
 "kind": "wait_for_simulation", "label": "…", "briefId": "brief_…",
 "criterion": "finished", "body": "…", "instruction": "…"}
```

Every attempt is recorded as a delivery on channel `notifier.argv`. A missing
program, a non-zero exit or a timeout records a failure and leaves the brief
claimable through the pull tools; a notifier is never configured by a brief and
never carries credentials.

## Resources and prompts

Resources: `virtuoso://status`, `virtuoso://state`,
`virtuoso://connections`, `virtuoso://tasks`, `virtuoso://runtime/{id}`,
`virtuoso://tasks/{taskId}`, `skill://<name>/<path>` and
`docs://agent-workflows`.

`virtuoso://tasks` lists the watch tasks of every connection with their brief
state and the number of pending briefs; `virtuoso://tasks/{taskId}` reads one
task with its recent samples and briefs.

Prompts: `schematic-bringup`, `spectre-run`, `maestro-long-run`,
`connection-bringup` and `simulation-watch`.

## Sessions

Every initialized client gets a session id (`Mcp-Session-Id`). The settings
card lists sessions with the client name/version, call count, last activity and
the delivery mode `initialize` detected. Close one session or all sessions
there. Rotating or revoking the token closes every session. Idle sessions expire
after 30 minutes.

A session is not an owner. A task belongs to the ledger row plus the token
scope, so a brief whose originating session expired stays `pending` and is
claimable by the next session. `initialize` reports how many briefs are
waiting, so a reconnect self-heals.

## Security

- Loopback only: a non-loopback peer is rejected even with a valid token.
- Bearer token, stored hashed; rotate from the card. The token is shown once.
- Browser cross-site requests are not accepted; this endpoint is for local
  processes, not web pages.
- `admin` operations are the substitute for DSH permission cards; grant it only
  to agents you would give Full access to this DSH profile.
- Secrets passed to `vb_save_connection` are write-only and never returned.
- An MCP token cannot wake a DSH session it does not own: only a watch a DSH
  session submitted is delivered as a DSH follow-up.
- A brief is history-free, carries no credentials and authorizes no remote
  cancellation.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| HTTP 404 | MCP is disabled, or the URL path is wrong |
| HTTP 401 | No token configured, or the bearer token is stale |
| HTTP 403 | The request did not come from loopback |
| HTTP 415 | Missing `Content-Type: application/json` |
| Connection refused | DSH is not running, or the port changed |
| Tool missing from `tools/list` | The profile or scope excludes it, the parity switch is off, or it belongs to another delivery method |
| `needs the task watcher, which is switched off` | The **Task watcher** switch is off |
| `no method: tasks/get` | This session does not use task handles; read briefs the way `initialize` detected |
| `the task watcher is unavailable` | The ledger could not be opened; read the plugin log |
| Submit answers `FAILED` with a checker tail | The checker broke the contract; nothing was stored |
| `unknown task` on `tasks/*` | The handle belongs to another token, or a rotation dropped it |
| `too many concurrent vb_task_wait calls` | Four long-polls are already held for this token |
| No `tasks` capability | The watcher is unavailable, so there is nothing to track |

The MCP server needs the DSH web server. If the plugin reports that the web
server is unavailable, the endpoint is disabled; run DSH with its web UI and
reload the plugin.
