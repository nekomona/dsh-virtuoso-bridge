# MCP server

The plugin exposes its managed Virtuoso Bridge as a local **Streamable HTTP**
MCP server. Other local agents (Claude Code, Codex CLI, Cursor, a second DSH
profile) use the same tunnel, daemon, venv and script workers as DSH; there is
no second runtime to configure.

## Enable it

1. Open **Virtuoso Bridge** in the left sidebar.
2. Scroll to **MCP server**.
3. Press **Enable**.
4. Choose the **default tool profile** and the **default authorization scope**;
   a newly issued token inherits both.
5. Press **Issue token**; the new line shows its secret at once. The settings
   file keeps only the hash, while the secret itself is held by the DSH
   credentials service, so **Show** can bring it back later.

The **Issued tokens** list at the bottom of the card is a grid with one line
per token, under shared headers: the name, its own toolset and access, the
token with its middle replaced by dots, then **Copy**, **Copy JSON** and
**Invalidate**. **Show** replaces the dotted token with its secret and turns
into **Hide**; while a token is hidden, **Copy** and **Copy JSON** are off,
because a client configuration without its key is of little use. A token
issued before its secret was stored, or while the credentials plugin was off,
cannot be shown: its **Show** is disabled and the line offers **New secret**
instead, which re-issues a secret for that same token, keeps its name, toolset
and access, and closes the sessions the old secret opened. A token nobody
named is shown under the client name its first session reported, or else under
the last four characters of its key. Hovering the name reveals **Edit**, and a
double click on it does the same; **Enter** finishes the edit. A token that
opened a session carries an indented **Activities** line underneath, which
folds out the sessions it opened. **Invalidate** drops that token, its stored
secret and its sessions; a session's **Close** ends that session alone.

Two switches in the configuration panel change what an agent sees:

| Switch | Effect |
| --- | --- |
| **Task watcher** (its own card) | Turns the whole watch feature off or on, live. Off closes the ledger, stops every sample timer and hides all nine watch tools from `tools/list` and from the DSH tools. |
| **Also offer the stock MCP tool names** (MCP card) | On by default. Off removes the ten verbs that exist only to mirror the upstream MCP server's tool list. |

The endpoint is:

```text
http://127.0.0.1:32161/__dsh/virtuoso-bridge/mcp
```

The listener binds only to `127.0.0.1` and is independent of GUI authentication
and the GUI port. **Migration:** replace the old GUI-based URL once, keeping
your previously issued bearer token. After a host restart initialize a new
session using the same endpoint and token. Do not reuse an old session ID.

The default port is 32161. For another profile or a collision, enter an unused
port (1024–65535) on the MCP card and press Enter. This persists `mcp.port`,
closes existing sessions and requires updating client URLs. A bind failure
displays an error, not a random fallback URL. Never send a token to a port
until the intended profile shows a listening endpoint. Disabling MCP closes
its socket without deleting tokens.

## Client configuration

```json
{
  "mcpServers": {
    "vbridge-dsh": {
      "type": "http",
      "url": "http://127.0.0.1:32161/__dsh/virtuoso-bridge/mcp",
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

Both belong to the access token that makes the call: the card's values are the
defaults a new token inherits, and each token carries its own from then on. A
session may call only what its own token allows, so one agent can be given
`extended` + `admin` while another stays on `core` + `readOnly`.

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

**Python execution requires at least `standard` scope** and a profile exposing the tool. The default `readOnly` scope cannot run Python. Both `standard` and `admin` can invoke `vbridge_script_run` and submit simulation checkers. These run with the plugin host's OS permissions, not a DSH agent's file sandbox or per-call approval. A virtual environment isolates dependencies, not filesystem access. Checkers can repeat after the MCP client disconnects. Connected scripts can also exercise remote bridge privileges, including SKILL in the CIW. Issue these tokens only to trusted code execution clients; use `readOnly` for inspection.

Ten of the eleven extended verbs exist only so this server answers the tool
names the upstream MCP server exposes. With **Also offer the stock MCP tool
names** switched off, `extended` lists 36 tools instead of 46 and every
profile below `extended` is unchanged; a hidden verb answers `-32602` and says
the switch is off.

### Agent results

Both catalogs return one compact JSON text block for tool data, not a second
`structuredContent` copy. Images remain separate. Check `isError` and the
reported operation state; a successful RPC can still describe a failed job.
Task handles and brief leases are retained. For ordinary tool data over 200,000
characters, expect a marked preview; narrow the query or summarize at source.

Shell command results omit exact input echoes, not actual stdout. Script run
returns the job ID, state, results and diagnostics. Use `vbridge_script_status`
for timing and worker details. Request `sections: ["agents"]` for individual
sessions rather than the default count. Use `vbridge_describe` in hybrid mode
to find deferred operations before invoking them with `vbridge_call`.

### What a session may call

A client that cannot see a tool has no way to tell "gated" from "absent", and
the `initialize` instructions do not reach every agent. So the answer is a tool
response: **`vbridge_status` carries `access`** alongside state, except for
help-only requests. Example access object:

```json
{"profile": "core", "scope": "readOnly", "parityTools": true,
 "delivery": "wait", "watcher": true, "callableTools": 16}
```

Every gate that can hide a tool reports the same way, and `tools/call` enforces
all of them — including the profile, which a client could otherwise bypass by
naming a tool it saw in an earlier session:

| `kind` | Cause | `unlock` |
| --- | --- | --- |
| `profile` | the tool belongs to a higher profile | set this token's profile |
| `scope` | the tool needs a higher scope | set this token's scope |
| `parity` | a stock-list verb, and the switch is off | switch the parity verbs on |
| `watcher` | a watch tool, and the task watcher is off or unavailable | switch the task watcher on |
| `delivery` | the brief-retrieval tool of another delivery method | read briefs the way this session does |

A refused call answers `-32602` with the reason, the `unlock` sentence and the
same fields in `error.data`.

### Errors name MCP tools

The manager is shared with the DSH tools, so its failures mention
`virtuoso_bridge_runtime action "start"` and `virtuoso_bridge_setup with action
"install"`. Those names mean nothing to an MCP client, so a tool result is
rewritten before it leaves the server: the DSH tool and action become the MCP
tool that does the same work (`vbridge_start`, `vbridge_setup_install`, …). When
the tool a message asks for is itself gated in this session, the result also
says so in the `gated` field instead of sending the client into a refusal it
cannot explain.

## Tools

Inspection: `vbridge_status`, `vbridge_connections`, `vbridge_instances`,
`vbridge_host_key`, `vbridge_ping`, `vbridge_test_connection`,
`vbridge_setup_status`, `vbridge_setup_diagnose`, `vbridge_script_status`,
`vbridge_script_list`, `vbridge_api_describe`.

Lifecycle and execution: `vbridge_start`, `vbridge_stop`, `vbridge_restart`,
`vbridge_select_instance`, `vbridge_deploy_daemon`, `vbridge_evaluate`,
`vbridge_api_call`, `vbridge_script_run`, `vbridge_script_cancel`.

Configuration: `vbridge_trust_host`, `vbridge_save_connection`,
`vbridge_delete_connection`, `vbridge_setup_install`, `vbridge_setup_configure`,
`vbridge_clear_cache`.

Watch tasks: `vbridge_task_submit`, `vbridge_task_list`, `vbridge_task_status`,
`vbridge_task_cancel`, `vbridge_task_briefs`, `vbridge_task_wait`, `vbridge_task_ack`,
`vbridge_task_sweep`, and the admin-only `vbridge_task_notify`.

Extended domain verbs: `vbridge_list_libraries`, `vbridge_list_cells`,
`vbridge_check_schematic`, `vbridge_screenshot`, `vbridge_simulate`,
`vbridge_read_waveform`, `vbridge_search_docs`, `vbridge_lookup_skill`,
`vbridge_describe_skill`, `vbridge_load_file`, `vbridge_ciw`. All but `vbridge_ciw` are the
stock-list verbs the parity switch controls.

`vbridge_api_call` reaches any public bridge Python method; `vbridge_script_run` runs
batched Python with `connect()`, `emit()` and the PDK helpers
(`list_pdk()`, `search_pdk()`, `describe_pdk()`).

### Naming the runtime

Every tool that acts on a runtime takes `connection` (id or name) and `runtime`
(id). Without one, the call lands on the default connection's runtime, or on the
only live runtime, and is refused when several are live — so pass the name as
soon as two connections run at once. `vbridge_status` takes `connection` to
narrow its answer to one connection and refuses an unknown name instead of
answering for all of them.

### What a verb leaves out

A domain verb answers with what the next step needs, and says where the rest
is:

| Tool | Returns | The rest |
| --- | --- | --- |
| `vbridge_api_describe` | with no `target`: an index of targets with their method, property and child **names** | `target` for signatures and parameters; `target` plus `method` for one docstring |
| `vbridge_list_libraries` | each library with its `path` and `technologyLibrary` | — |
| `vbridge_list_cells` | cell and view names | `vbridge_api_call` for the full cell objects |
| `vbridge_read_waveform` | per-signal statistics | `vbridge_api_call` or `vbridge_script_run` for the raw samples |
| `vbridge_lookup_skill`, `vbridge_describe_skill` | documentation | `vbridge_evaluate` to run one |
| `vbridge_search_docs` | the matching hits only | — |

The full API index is about 300 kB, so the unfiltered answer is the compact
index: it names every target and method without the signatures, parameters,
docstrings or class bodies.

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

`vbridge_task_submit` arguments: `kind` (required), `connection`, `sub_instance`,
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

- `vbridge_task_wait` long-polls one connection (default 60 s, maximum 300 s) and
  returns as soon as a brief exists, already claimed with its lease. A timeout
  means **no brief yet**, not that the watch failed: the task keeps sampling, so
  call it again.
- `vbridge_task_briefs` claims the briefs that are already waiting; `task` narrows
  it to one task. Claiming leases a brief (default 5 minutes, maximum 1 hour) so
  a second claimer cannot take it.
- `vbridge_task_ack` acks a claimed brief with the `brief` and `lease` ids the claim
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

`vbridge_task_sweep` (admin) runs the stale check now and trims the ledger:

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
| `vbridge_task_submit` | 6 per minute |
| `vbridge_task_cancel` | 12 per minute |
| `vbridge_task_wait` | 30 per minute, at most 4 concurrent waiters per token |
| `vbridge_task_briefs`, `vbridge_task_ack` | 60 per minute |
| `vbridge_task_sweep` | 2 per minute |
| `vbridge_task_notify` | 6 per minute |

## One delivery method per session

A watch result can be read three ways, and an agent must never see two tools
doing the same job. `initialize` detects the one method the client can use and
the session keeps it for its lifetime; a second `initialize` renegotiates.

| Mode | Detected when | The session reads a brief with | Not offered |
| --- | --- | --- | --- |
| `handles` | the negotiated version is `2025-11-25` **and** the client declares `capabilities.tasks` | `tasks/result` on a task-augmented `vbridge_task_submit` | `vbridge_task_wait`, `vbridge_task_briefs` |
| `wait` | anything else | `vbridge_task_wait` | `vbridge_task_briefs` |
| `pull` | only when `mcp.delivery` is set to `pull` | `vbridge_task_briefs` | `vbridge_task_wait` |

`vbridge_task_submit`, `vbridge_task_ack` and the other watch tools stay in every mode:
a handle claims a brief but never acks it, so the ack remains a tool.

- `tools/list` offers only the chosen method, and calling another one answers
  `-32602` naming the method this session uses.
- A `handles` session must augment the submit: `tools/list` marks it
  `execution.taskSupport: "required"` and a plain submit is refused, because a
  plain submit would leave the brief unreachable in that session.
- `tasks/*` answers `-32601` and the notification stream answers `405` in a
  session that does not use handles.
- `capabilities.tasks` is advertised only to a `handles` session, and only
  while a watcher exists.
- The instructions returned by `initialize` describe the detected method, and
  the settings card shows it next to every session.
- `mcp.delivery` in the settings file overrides detection (`auto`, `handles`,
  `wait`, `pull`); the default is `auto`.

## Task handles

`vbridge_task_submit` is the one call whose result arrives later, so it is the one
tool that supports the **tasks extension** of protocol `2025-11-25`. A session
that `initialize` detected as `handles` is advertised
`tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } }` while a
task watcher exists, and `tools/list` marks `vbridge_task_submit` with
`execution.taskSupport: "required"`.

Send `params.task` with a `tools/call` for `vbridge_task_submit` (optionally with a
`ttl`):

```json
{"jsonrpc": "2.0", "id": 1, "method": "tools/call",
 "params": {"name": "vbridge_task_submit", "arguments": {"kind": "wait_for_resource"},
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
  token's id answer identically, so a task id cannot be probed. Revoking the
  token, or disabling MCP, drops every handle of that token; the ledger task and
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
Supported streams send HTTP 200 headers immediately, even with no pending events.
An optional GET that returns 405 (`Allow: POST, DELETE, OPTIONS`) does not end
the session. Continue sending tool calls by POST without reconnecting.

| Response | Cause |
| --- | --- |
| 406 | `Accept: text/event-stream` is missing |
| 400 | the `Mcp-Session-Id` header is missing |
| 404 | the session is unknown, expired, or belongs to another token |
| 405 | the task watcher is unavailable, or this session does not use task handles |
| 429 | more than four streams for this token |

The stream is an accelerator. The ledger plus `vbridge_task_briefs` /
`vbridge_task_wait` remains the baseline and needs no stream at all.

## Out-of-band notifier

When no session can be woken, a brief can also reach a program an administrator
configured. `vbridge_task_notify` is **admin-only**; the DSH tool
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

Every initialized client gets a session id (`Mcp-Session-Id`), and the session
belongs to the token that opened it: a request that presents another token gets
the same `404 unknown session` as one that presents an id that never existed.
The settings card folds the sessions of a token out under its line, with the
client name/version, call count, last activity and the delivery mode
`initialize` detected. **Close** ends one session; **Invalidate** closes the
sessions of that token with it. Idle sessions expire after 30 minutes.

The right sidebar identifies an MCP session as `<access token name>_<session
id>`, so an action it started can be traced back to the token that was allowed
to start it.

A session is not an owner. A task belongs to the ledger row plus the token
scope, so a brief whose originating session expired stays `pending` and is
claimable by the next session. `initialize` reports how many briefs are
waiting, so a reconnect self-heals.

## Security

- Loopback only: a non-loopback peer is rejected even with a valid token.
- Bearer tokens, stored hashed in the settings file, with the secret itself in
  the DSH credentials service; issue, name, re-scope, show and revoke them from
  the card. Each one grants only its own profile and scope.
- Browser cross-site requests are not accepted; this endpoint is for local
  processes, not web pages.
- `admin` operations are the substitute for DSH permission cards; grant it only
  to agents you would give Full access to this DSH profile.
- Secrets passed to `vbridge_save_connection` are write-only and never returned.
- An MCP token cannot wake a DSH session it does not own: only a watch a DSH
  session submitted is delivered as a DSH follow-up.
- A brief is history-free, carries no credentials and authorizes no remote
  cancellation.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| HTTP 404 | Wrong URL path or stale session ID; reinitialize |
| HTTP 401 | Check the endpoint first. The old GUI listener may require GUI login. The dedicated listener distinguishes no issued tokens, missing bearer and invalid token. Check the issuing profile and client header before rotating a key. |
| HTTP 403 | Non-loopback peer, wrong Host or cross-origin browser request |
| HTTP 415 | Missing `Content-Type: application/json` |
| Connection refused | Check host startup, MCP enablement and the saved fixed port |
| Tool missing from `tools/list` | The profile or scope excludes it, the parity switch is off, or it belongs to another delivery method; `vbridge_status` lists every gated tool with what unlocks it |
| `requires the … scope` / `belongs to the … profile` | The call named a gated tool; the message and `error.data.unlock` say what to change |
| An error names `vbridge_start` but the call is refused | The session may not call it; the same answer carries `Not callable in this session` |
| `needs the task watcher, which is switched off` | The **Task watcher** switch is off |
| `no method: tasks/get` | This session does not use task handles; read briefs the way `initialize` detected |
| `the task watcher is unavailable` | The ledger could not be opened; read the plugin log |
| Submit answers `FAILED` with a checker tail | The checker broke the contract; nothing was stored |
| `unknown task` on `tasks/*` | The handle belongs to another token, or revoking that token dropped it |
| `too many concurrent vbridge_task_wait calls` | Four long-polls are already held for this token |
| No `tasks` capability | The watcher is unavailable, so there is nothing to track |

The DSH host plugin must be running. The GUI does not serve MCP requests.
