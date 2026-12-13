# Exposing the Virtuoso Bridge plugin as an MCP server

**Status:** implemented · **Date:** 2026-12-12 · **Scope:** local agents on the same machine

This document specifies the implemented MCP interface for `@nekomona/dsh-virtuoso-bridge`, lists the
tools it would expose, and compares that surface with the optional MCP adapter that ships
inside upstream `virtuoso-bridge-lite` (`mcp_server.py`, tool definitions at
`virtuoso-bridge-lite/mcp_server.py:265`).

---

## 1. Summary

The plugin already exposes the bridge to DSH agents through four action tools
(`virtuoso_bridge_runtime`, `virtuoso_bridge_api`, `virtuoso_bridge_script`,
`virtuoso_bridge_setup`) plus eight `virtuoso_bridge_watch_*` tools for long-horizon
watches, and keeps one process-wide runtime — SSH tunnel, remote daemon, venv, script
workers — alive across every conversation and subagent.

Other local agents (Claude Code, Codex CLI, Cursor, a second DSH profile, a local script)
cannot see those tools. They can run upstream's `mcp_server.py`, which opens its own
tunnel and daemon, or configure the bridge by hand. Both paths bypass what the plugin
actually adds: managed installation, connection profiles, host-key trust, automatic-session
discovery, daemon deployment, script workers and CIW capture.

**Proposal:** embed a local MCP server in the plugin, backed by the *same*
`BridgeManager` instance the DSH tools use, reachable over **Streamable HTTP** on the
existing DSH `webServer` at `/__dsh/virtuoso-bridge/mcp`.

The MCP surface is deliberately **not** a 1:1 copy of the DSH tools (one mega-tool with an
action enum is poor MCP ergonomics) and **not** a 1:1 copy of upstream's 26 domain tools
(they assume per-process ownership and a locally configured bridge). It is:

* **35 core tools** — state, lifecycle, setup, connections, generic execution
  (`vbridge_evaluate`, `vbridge_api_call`, `vbridge_script_run`) and the watch tasks
  (`vbridge_task_*`), i.e. the plugin's differentiators;
* **11 extended tools** — upstream-compatible domain verbs (libraries, cells, schematic
  check, screenshot, Spectre, waveform, docs search, SKILL lookup, load file, CIW read)
  that have a stable mapping and real agent value;
* **resources, prompts and the same skills extension** upstream uses, so instructions and
  URIs transfer between the two servers.

## Implementation status

Implemented on 2026-12-12:

* **PDK helpers** — `runtime/vb_pdk.py` exposes `list_pdk`, `search_pdk` and
  `describe_pdk` to every `virtuoso_bridge_script` job (also as `pdk.*`);
  the installed skill documents them in `references/pdk-python-api.md`.
* **MCP server** — `lib/mcp/` implements the Streamable HTTP endpoint, the
  46-tool registry, resources, prompts, sessions, token hashing, rate limits and
  the readOnly/standard/admin scopes.
* **Watch tasks over MCP** — the plugin's durable task ledger is exposed as
  `vbridge_task_submit/list/status/cancel/briefs/wait/ack/sweep` plus the admin-only
  `vbridge_task_notify`; `vbridge_task_submit` supports the tasks extension
  (`tasks/get|result|cancel|list`, `execution.taskSupport`), and a `GET`
  `text/event-stream` stream pushes `notifications/tasks/status` for the
  handles of the calling token.
* **Settings panel** — the **MCP server** card enables the endpoint, sets the default
  profile and scope, and ends with the **Issued tokens** grid: one line per access
  token under shared headers, with its name, its own toolset and access, the token
  with its middle replaced by dots, **Show** / **Hide** beside it, and **Copy** /
  **Copy JSON** / **Invalidate**. A hidden token copies nothing, because a client
  configuration without its key is of little use; a token whose secret was never
  stored offers **New secret** instead of **Show**.
  A token that opened a session carries an indented **Activities** line that folds
  out those sessions. Two switches sit beside it: **Task watcher** turns the whole
  watch feature off and on live, and **Also offer the stock MCP tool names** hides
  the ten verbs that only mirror the upstream tool list.
* **One delivery method per session** — `initialize` detects it (task handles for
  a `2025-11-25` client that declares `capabilities.tasks`, a long-poll otherwise,
  or the `mcp.delivery` override) and the session is offered only that method's
  tools; `tasks/*` and the stream answer `-32601` / `405` elsewhere.
* **Tool names carry the prefix `vbridge_`** — `vb_` read as an abbreviation of
  the software itself, so every MCP tool is `vbridge_*` and the generated client
  configuration keys the server `vbridge-dsh`. CSS classes, the `x-vb-token`
  header, the `__DSH_VIRTUOSO_BRIDGE__` global and the `runtime/vb_*.py` modules
  are internal names and stay.
* **A session is told what it may not call** — `vbridge_status` carries `access`
  (profile, scope, parity switch, delivery, watcher and every gated tool grouped
  by what unlocks it), `tools/call` enforces the profile as well as the scope, and
  a refusal answers with the reason plus the `unlock` sentence. Instructions,
  prompts and resources do not reach every agent, so a tool response does.
* **Errors name MCP tools** — manager failures that mention
  `virtuoso_bridge_runtime action "start"` are rewritten to `vbridge_start`
  before they leave the server, and a message that asks for a tool this session
  may not call says so in the same answer.
* **Every runtime verb names its runtime** — `connection` and `runtime`
  arguments on the tools that act on one, `vbridge_status` narrows to one
  connection, and the verbs that used to return a partial answer now say where
  the rest is: `vbridge_list_libraries` returns paths and technology libraries,
  and an unfiltered `vbridge_api_describe` returns the compact index instead of
  the ~300 kB dump.
* **Tests** — `tests/mcp-*.test.mjs`, `tests/watch-*.test.mjs` and
  `tests/pdk.test.mjs` cover the protocol, registry, server, settings, task
  watcher and PDK discovery.

### Configuring the server

1. Open **Virtuoso Bridge** in the left sidebar and find **MCP server**.
2. Press **Enable**, then choose the default tool profile (`readonly`, `core`,
   `extended`) and the default authorization scope (`readOnly`, `standard`,
   `admin`); a newly issued token inherits both.
3. Press **Issue token**; the new line shows its secret at once, and **Show** brings
   it back later. The settings file keeps only the hash, while the DSH credentials
   service keeps the secret.
4. Paste the configuration into the MCP client. The endpoint is
   `http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp` with an
   `Authorization: Bearer <token>` header.
5. In the **Issued tokens** grid, name each token and give it its own toolset and
   access; the sessions it opened fold out under an indented **Activities** line,
   each with a **Close** button, and **Invalidate** drops that token, its stored
   secret and its sessions. A tool is listed only when both the profile and the
   scope of the calling token allow it.

The default is `core` + `readOnly`. `standard` grants code execution in the
bridge venv and the CIW; `admin` adds connection, trust, install and cache
actions. The operator reference is [mcp-server.md](mcp-server.md).

---


## 2. Constraints and non-goals

### Constraints

1. **One runtime per profile.** The tunnel, daemon, venv and workers are process-wide and
   shared by every DSH conversation. A second MCP-owned runtime would create a split brain:
   two tunnels to the same host, two daemons racing for the same port, two venvs, divergent
   state in the dashboard. MCP must call the existing manager.
2. **No new engine.** The plugin wraps existing VBL/DSH APIs rather than adding parallel
   infrastructure (`docs/plugin-guide.md:661`). No MCP-side job store, dialog manager or
   simulation runner: `vbridge_script_run` reuses `manager.runScript`, and the one scheduler is
   the plugin's task watcher, which dispatches no simulation and only samples. Maestro and
   long simulations stay on the bridge APIs and the documented recipes.
3. **DSH permission cards are unavailable to non-DSH callers.** `save_connection`,
   `trust_host`, install and similar operations normally raise a DSH approval. An MCP
   client cannot answer it, so the MCP token scope becomes the authorization boundary.
4. **Local only.** No LAN/remote exposure in v1. Loopback peer check *and* token, not
   either one alone.
5. **Zero new runtime dependencies.** The plugin ships without dependencies; the protocol
   kernel and validator must too.

### Non-goals

* Replacing or forking upstream's MCP adapter.
* Giving each MCP client its own tunnel or daemon.
* Automatic launch of Virtuoso, lock removal, or process termination (upstream is explicit
  about this too).
* A second Maestro job runner or dialog automation surface; the task watcher only observes
  and never dispatches a simulation.
* Remote (non-loopback) MCP access, OAuth, or multi-user auth in v1.

---

## 3. Architecture

```text
 Claude Code      Codex CLI        Cursor          DSH profile B
      |               |              |                 |
      | HTTP          | HTTP         | HTTP            | HTTP
      v               v              v                 v
      +---------------+---------------+-----------------+
                              |
                              v
       POST http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp
                              |
                              v
 +-------------------------- DSH host process --------------------------+
 | lib/mcp/server.js   JSON-RPC, sessions, auth, rate limits, stream    |
 |   +- lib/mcp/registry.js   schemas, annotations, profiles, scopes     |
 |        +- lib/mcp/handlers.js                                        |
 |             +- BridgeManager  <- the same instance the DSH tools use |
 |             |    +- configured SSH tunnel (or none for local)        |
 |             |    +- remote daemon --> Virtuoso CIW                   |
 |             |    +- sidecar: status/describe/call/ciw/dialogs        |
 |             |    +- script workers + script jobs                     |
 |             |    +- TaskWatcher: ledger, scheduler, wake, notifier   |
 |             +- SetupManager: venv, source, instructions, caches      |
 +----------------------------------------------------------------------+
```

Consequences that shape the design:

* `vbridge_status` and the dashboard show MCP clients next to DSH sessions. Every call is
  attributed (`mcp:<client name>/<session>`) through the existing
  `startAction`/`attachAgent` path, so the right-hand runtime panel stays truthful.
* `vbridge_stop` affects every agent in the profile. It must say so, return a conflict when
  other agents have active actions, and require `force: true` (admin scope) to proceed.
* A client that disconnects does not cancel an in-flight bridge mutation. Cancellation is
  advisory (`notifications/cancelled` stops the wait, not the daemon request), matching
  upstream's "never replay a mutation" stance. `vbridge_script_run` has a real cancel via
  `vbridge_script_cancel`.

### 3.1 Transport

**Streamable HTTP.** Registered from `index.js` in the same
`ctx.inject(['webServer'])` block that registers `lib/http.js`:

* `POST /__dsh/virtuoso-bridge/mcp` — one JSON-RPC message or a batch; replies with
  `application/json`, and notifications get `202 Accepted` and no body. The reply never
  switches to SSE: a long call is held open by the client, not streamed back.
* `GET` — the server-to-client notification stream. It needs `Accept: text/event-stream`
  and an `Mcp-Session-Id` header (`400` without one, `404` for an unknown id, `406` without
  the accept header) and delivers `notifications/tasks/status` for the task handles of the
  calling token. `405` without a watcher or task handles, `429` past four streams per token.
* `DELETE` — end an `Mcp-Session-Id` session.
* Sessions are optional for calls: a request without the header is answered statelessly.
  `initialize` creates one and returns its id in the `Mcp-Session-Id` response header; an
  unknown id is `404`. Idle TTL 30 min; the same timer prunes expired task handles and rate
  buckets.
* The existing `MAX_BODY_BYTES` (2 MiB) cap is reused; MCP adds a per-token rate limit.

**Why HTTP only.** One transport keeps the footprint small: every local agent and every DSH
session reach the same runtime, the same workers and the same dashboard view over one
loopback endpoint. There is no shim process to supervise, no second configuration format,
and no discovery file to keep fresh. A client that cannot speak Streamable HTTP is out of
scope for v1; the upstream stdio adapter remains available for that case (section 6.6).

### 3.2 Client configuration the plugin will generate

The dashboard's "Copy MCP config" action produces:

```json
{
  "mcpServers": {
    "vbridge-dsh": {
      "type": "http",
      "url": "http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

The token appears only in this explicit copy action. If DSH starts on a different port
later, copy the snippet again from the dashboard; there is no separate discovery file. The
copied snippet is a credential: keep the client config private, never commit it, and revoke
the token from the dashboard if it leaks.

---

## 4. Security model

### 4.1 Token and scope

* A set of MCP access tokens per DSH profile, 32 random bytes each, stored hashed in the
  settings store as records with their own name, profile and scope, and issued or revoked
  from the dashboard. The secret itself is kept by the DSH credentials service so the panel
  can show it again, and is dropped with the token. Bearer header, constant-time
  comparison, never logged.
* Default scope `readOnly`. The scope is enforced once, in the registry, from each
  tool's `minScope`; handlers never re-check and never widen.
* `standard` explicitly grants code execution: SKILL in the CIW, arbitrary Python in
  the bridge venv, and bridge mutations. The dashboard must say this in one sentence next
  to the selector.
* `admin` adds configuration and credentials (connections, trust, install, configure,
  cache clearing).
* Every tool call is written to the existing activity list with client name, tool name,
  scope and duration.

### 4.2 Network policy

* Loopback peer only: check `request.socket.remoteAddress` against
  `127.0.0.0/8`, `::1`, `::ffff:127.0.0.0/8`. A non-loopback peer is rejected
  even with a valid token (no `allowRemote` flag in v1).
* Reject browser cross-site origins before JSON parsing (the same origin logic as the
  dashboard route, `lib/http.js`), because a web page must never reach the MCP
  endpoint through a victim's browser.
* Require `Content-Type: application/json`; reject unknown `Mcp-Session-Id` values.
* Rate limits per token, all in a one-minute window: 60 calls/min default, 6/min for
  `vbridge_start`/`vbridge_restart`, 12/min for `vbridge_stop`, 2/min for `vbridge_setup_install`, 20/min for
  `vbridge_simulate`, 30/min for `vbridge_evaluate`/`vbridge_api_call`/`vbridge_script_run`, 6/min for
  `vbridge_task_submit`, 12/min for `vbridge_task_cancel`, 30/min for `vbridge_task_wait`, 60/min for
  `vbridge_task_briefs`/`vbridge_task_ack`, 2/min for `vbridge_task_sweep`, 6/min for `vbridge_task_notify`,
  and 240/60/60/30 per minute for `tasks/get`, `tasks/result`, `tasks/list` and
  `tasks/cancel`. A limit returns a structured `retryAfterMs`, not a generic error.
  At most 4 concurrent `vbridge_task_wait` or `tasks/result` calls and 4 notification streams
  are held per token.

### 4.3 Secrets

* `vbridge_save_connection` takes `secret` write-only, forwards it to
  `manager.saveConnection`, and returns only `{created, updated, connection}`.
* `vbridge_connections` and the `virtuoso://connections` resource never include tokens,
  passwords, key material or `extraEnv` values that look secret.
* `vbridge_host_key` shows fingerprints; `vbridge_trust_host` requires the fingerprint as
  an argument and never auto-trusts. A changed key of a trusted type is still a conflict.
* Error text is redacted defensively: the existing `truncate`/state compaction helpers
  are reused, and handlers never echo `secret`.

### 4.4 Scope matrix

| Tool group | Minimum scope |
| --- | --- |
| `vbridge_status`, `vbridge_connections`, `vbridge_instances`, `vbridge_host_key`, `vbridge_ping`, `vbridge_test_connection`, `vbridge_setup_status`, `vbridge_setup_diagnose`, `vbridge_script_status`, `vbridge_script_list`, `vbridge_api_describe` | readOnly |
| `vbridge_start`, `vbridge_stop`, `vbridge_restart`, `vbridge_select_instance`, `vbridge_deploy_daemon`, `vbridge_evaluate`, `vbridge_api_call`, `vbridge_script_run`, `vbridge_script_cancel` | standard |
| `vbridge_trust_host`, `vbridge_save_connection`, `vbridge_delete_connection`, `vbridge_setup_install`, `vbridge_setup_configure`, `vbridge_clear_cache` | admin |
| `vbridge_task_list`, `vbridge_task_status`, `vbridge_task_briefs`, `vbridge_task_wait`, `vbridge_task_ack` | readOnly |
| `vbridge_task_submit`, `vbridge_task_cancel` | standard |
| `vbridge_task_sweep`, `vbridge_task_notify` | admin |
| Extended domain verbs | readOnly or standard as listed in section 5.3 |

Claiming and acking a brief is ledger bookkeeping with no external effect, so it stays
`readOnly`; only submit, cancel, the sweep and the notifier touch anything outside the
ledger.

---

## 5. MCP surface

### 5.1 Server identity

| Field | Value |
| --- | --- |
| `name` | `virtuoso-bridge-dsh` (distinct from upstream `virtuoso-bridge`) |
| `title` | Virtuoso Bridge (DSH-managed) |
| `version` | plugin version, plus build id |
| Protocol | `initialize` negotiates `2025-11-25` or `2024-11-05` (an unsupported version falls back to `2025-11-25`); `server/discover` returns the same list. Upstream's `2026-07-28` is not implemented |
| Capabilities | tools, resources, prompts, skills extension `io.modelcontextprotocol/skills` (`directoryRead: false`), plus `tasks` (`list`, `cancel`, `requests.tools.call`) for a session that uses task handles while a task watcher exists |
| Images | `image` content blocks for `vbridge_screenshot` and `vbridge_read_waveform` |

`initialize.instructions` (short, never built from client input; the watch lines
name the delivery method this session detected, and one extra line is appended
when briefs are already waiting):

> This server shares one managed bridge runtime with every DSH conversation. Call
> `vbridge_status` first. Mutations affect other agents; `vbridge_stop` requires
> `force`. A "waiting" runtime needs the printed `load("...")` line run in the
> CIW. Never retry a mutation after a timeout: read `vbridge_status` and the returned
> request metadata first. Long-horizon work belongs in a watch task: `vbridge_task_submit`
> stores it in the plugin ledger, which outlives this session. Wait with
> `vbridge_task_wait`; a timeout means no brief has arrived yet. A brief never authorizes
> cancelling anything on the server: do the work, then ack it with `vbridge_task_ack`.

### 5.2 Profiles

| Profile | Contents | Typical caller |
| --- | --- | --- |
| `readonly` | the 11 inspection tools | dashboards, reviewers, read-only agents |
| `core` (default) | 35 tools: inspection + lifecycle + setup + execution + watch tasks | coding agents |
| `extended` | core + 11 upstream-compatible domain verbs = 46 tools (36 with the parity switch off) | agents doing schematic/layout/Spectre work |

The profile is a server setting, not a client argument, so a client cannot self-upgrade.
`tools/list` is filtered by both the profile and the token scope: a tool the caller may not
use is absent, never listed-then-rejected. A `readonly` profile at `readOnly` scope
lists exactly the 11 inspection tools. `tools/call` enforces the same two gates, so a
client that remembers a name from an earlier session cannot call it; the refusal names
the gate and what unlocks it, and `vbridge_status` lists every gated tool in its `access`
block.

### 5.3 Tool list

Legend — **Hints** are MCP annotations: `RO` readOnly, `D` destructive,
`I` idempotent, `OW` openWorld. **Map** is the manager/api call the handler reuses.

#### State and inspection (readOnly)

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vbridge_status` | Compact state: setup, connection, runtime, daemon, selected instance, dialogs, attached agents, active actions, plus `access` (profile, scope and every gated tool with what unlocks it). Start here. | `connection?` (narrows to one connection), `wait_ms?`, `sections?[]` | RO, I, OW | `manager.getAgentState()` |
| `vbridge_connections` | Saved connection profiles, redacted. | `include_disabled?` | RO, I | `store.snapshot()` + `compactConnection` |
| `vbridge_instances` | Discover automatic-session daemons; shows the selected port and workdir. | `connection?`, `timeout_sec?` | RO, I, OW | `manager.listInstances()` |
| `vbridge_host_key` | Probe host keys and return fingerprints without connecting. | `connection?` | RO, I, OW | `manager.inspectHostKey()` |
| `vbridge_ping` | Round-trip the sidecar and report daemon health. | `connection?`, `runtime?` | RO, I, OW | `runtime.sidecar.request('status')` |
| `vbridge_test_connection` | SSH/auth reachability probe without starting a runtime. | `connection?` | RO, I, OW | `manager.testConnection()` |
| `vbridge_setup_status` | Venv, source mode, installed version; optional preflight. | `refresh?`, `preflight?` | RO, I | `manager.refreshSetup()` |
| `vbridge_setup_diagnose` | Readiness checks (python, venv, import, backends, source). | — | RO, I, OW | `manager.diagnose()` |
| `vbridge_script_status` | One script job snapshot, with the CIW block when settled. | `job_id`, `wait_ms?` | RO, I | `manager.getScript()` |
| `vbridge_script_list` | Recent script jobs. | `limit?`, `cursor?` | RO, I | `manager.listScripts()` |
| `vbridge_api_describe` | Describe the bridge API at three zoom levels; without a `target` it answers with the compact index (target, method, property and child names). | `target?`, `method?`, `depth?`, `connection?`, `runtime?` | RO, I, OW | `manager.describeApi()` |

#### Lifecycle (standard)

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vbridge_start` | Start or reuse the managed tunnel and daemon. Returns `running`, `waiting` (needs CIW load) or `needs-trust`. | `connection?`, `sub_instance?`, `work_dir?`, `wait_ms?` | D=false, I=false, OW | `manager.startRuntime()` |
| `vbridge_stop` | Stop the shared runtime. Refuses while other agents have active actions unless `force`. | `connection?`, `runtime?`, `force?` | D, I, OW | `manager.stopRuntime()` |
| `vbridge_restart` | Stop then start the same runtime. | as `vbridge_start` | D, I=false, OW | `manager.startRuntime({restart:true})` |
| `vbridge_select_instance` | Choose a discovered automatic-session port, optionally with its workdir. | `connection?`, `port` (required), `work_dir?` | D=false, I=false, OW | `manager.selectInstance()` |
| `vbridge_deploy_daemon` | Prepare/upload the daemon bootstrap and return the CIW load line. | `connection?`, `replace?` | D=false, I=false, OW | `manager.deployDaemon()` |
| `vbridge_evaluate` | Run one SKILL expression (max 64k chars). | `expr` (required), `timeout?`, `connection?`, `runtime?` | D, I=false, OW | `callApi client.execute_skill` |
| `vbridge_api_call` | Call any public bridge Python API method; the generic escape hatch. | `target?`, `method`, `args?`, `kwargs?`, `timeout_sec?`, `description?`, `connection?`, `runtime?` | D, I=false, OW | `manager.callApi()` |
| `vbridge_script_run` | Batched Python in the plugin venv; returns a job id when not settled. | `description`, `code?` xor `path?`, `connect?`, `timeout_sec?`, `wait_ms?` | D, I=false, OW | `manager.runScript()` |
| `vbridge_script_cancel` | Cancel a script job. | `job_id` | D=false, I, OW | `manager.cancelScript()` |

#### Configuration (admin)

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vbridge_trust_host` | Trust one fingerprint the human confirmed. Never auto-trusts. | `connection?`, `fingerprint` (required), `sub_instance?` | D=false, I=false, OW | `manager.trustHost()` |
| `vbridge_save_connection` | Create or retarget a connection; secrets are write-only. | `config`, `secret?` | D=false, I=false, OW | `manager.saveConnection()` |
| `vbridge_delete_connection` | Delete a saved profile. | `connection` (required) | D, I | `manager.deleteConnection()` |
| `vbridge_setup_install` | Create/repair/update the venv; returns pending for long installs. | `recreate?`, `confirm?`, `wait_ms?` | D=false, I=false, OW | `manager.install()` |
| `vbridge_setup_configure` | Persist runtime defaults and the source selection. | `settings?`, `source?` | D=false, I=true | `manager.updateSettings/updateSource()` |
| `vbridge_clear_cache` | Clear one cache: `pip`, `sources`, `jobs`, `results`, `logs`. | `cache` (required) | D, I | `manager.clearCache()` |

#### Watch tasks (core)

A watch task lives in the plugin ledger, not in a session: an MCP client submits, inspects,
claims and acks, and the scheduler samples on the plugin's own timer. `vbridge_task_submit` is
the only tool that accepts the tasks extension (`params.task`).

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vbridge_task_submit` | Submit a `wait_for_resource` or `wait_for_simulation` watch; the checker is test-run first and a rejected checker stores nothing. | `kind` (required), `connection?`, `sub_instance?`, `label?`, `poll_interval_ms?`, `predicate?`, `required_consecutive?`, `code?` xor `path?`, `criteria?[]`, `timeout_sec?`, `connect?` | D=false, I=false, OW | `watcher.submit()` |
| `vbridge_task_list` | The watch tasks of one connection: kind, state, next sample, consecutive progress, last error, brief state. | `connection?`, `state?`, `limit?` | RO, I | `watcher.list()` |
| `vbridge_task_status` | One task with its recent samples and its briefs; the samples explain why a watch has not fired. | `connection?`, `task` (required) | RO, I | `watcher.status()` |
| `vbridge_task_cancel` | Stop sampling one task; its pending briefs become undelivered. | `connection?`, `task` (required) | D=false, I, OW | `watcher.cancel()` |
| `vbridge_task_briefs` | Claim the pending briefs of one connection under a lease. | `connection?`, `task?`, `lease_ms?` | RO, I | `watcher.claim()` |
| `vbridge_task_wait` | Long-poll until a brief exists (claimed, with its lease) or `wait_ms` elapses. | `connection?`, `task?`, `wait_ms?`, `lease_ms?` | RO, I | `watcher.wait()` |
| `vbridge_task_ack` | Ack a claimed brief with the lease id the claim returned; idempotent. | `connection?`, `brief`, `lease` (required) | RO, I | `watcher.ack()` |
| `vbridge_task_sweep` | Run the stale check now and drop terminal tasks past retention; a pending brief is never removed. | `connection?` | D=false, I, OW | `watcher.sweep()` |
| `vbridge_task_notify` | Admin only: `show`, `configure` or `run` the out-of-band notifier (argv array, absolute `argv[0]`, never a shell command; the brief reaches it over stdin or a configured file). | `action` (required), `connection?`, `argv?[]`, `mode?`, `file?`, `timeout_sec?`, `enabled?` | D=false, I=false, OW | `watcher.notifierStatus()` / `configureNotifier()` / `flushNotifier()` |

Claiming, waiting and acking are annotated read-only because they touch only the ledger —
the same reason they stay in the `readOnly` scope (section 4.4).

#### Extended: upstream-compatible domain verbs

| Tool | Description | Arguments | Hints | Upstream counterpart |
| --- | --- | --- | --- | --- |
| `vbridge_list_libraries` | Libraries visible in the running session, each with its path and technology library. | `connection?`, `runtime?` | RO, I, OW | `list_libraries` |
| `vbridge_list_cells` | Cells and views of one library, by name. | `lib`, `connection?`, `runtime?` | RO, I, OW | `list_cells` |
| `vbridge_check_schematic` | `schCheck` + `dbSave` with scoped CIW diagnostics. | `lib`, `cell`, `view?`, `connection?`, `runtime?` | D=false, I, OW | `check_schematic` |
| `vbridge_screenshot` | Capture a Virtuoso window; returns an image block and a saved path. | `window?`, `path?`, `connection?`, `runtime?` | D=false, I=false, OW | `screenshot` |
| `vbridge_simulate` | Run one `.scs` netlist and return stats + chart path. | `netlist`, `mode?`, `timeout_sec?`, `connection?`, `runtime?` | D=false, I=false, OW | `simulate` |
| `vbridge_read_waveform` | PSF per-signal statistics; the raw samples stay behind `vbridge_api_call`. | `path`, `signals?[]`, `at?[]`, `connection?`, `runtime?` | RO, I | `read_waveform` |
| `vbridge_search_docs` | Search installed Cadence documentation; returns the matching hits only. | `query`, `limit?`, `connection?`, `runtime?` | RO, I, OW | `search_docs` |
| `vbridge_lookup_skill` | Find SKILL functions by name fragment; documentation only. | `query`, `connection?`, `runtime?` | RO, I | `lookup_skill` |
| `vbridge_describe_skill` | Documentation for one SKILL function; running it needs `vbridge_evaluate`. | `func`, `connection?`, `runtime?` | RO, I | `describe_skill` |
| `vbridge_load_file` | Load a local `.il` file into Virtuoso. | `path`, `timeout_sec?`, `connection?`, `runtime?` | D, I=false, OW | `load_file` |
| `vbridge_ciw` | Recent CIW transcript lines for diagnostics. | `connection?`, `runtime?`, `lines?` | RO, I, OW | — (plugin-only) |

`connection` and `runtime` name the runtime a verb means; without one the call lands
on the default connection's runtime, or on the only live one, and is refused when
several are live.

That is **35 core + 11 extended = 46 tools**; a `readonly` deployment exposes 11.
Section 5.4 records what changed from the DSH tools; sections 5.5-5.10 cover omissions,
output, resources, prompts, skills and protocol details.

### 5.4 How these tools differ from the DSH plugin tools

The plugin exposes four action tools with action enums — `virtuoso_bridge_runtime`
(18 actions), `virtuoso_bridge_api` (2), `virtuoso_bridge_script` (4) and
`virtuoso_bridge_setup` (9), 33 actions in four schemas — plus eight
`virtuoso_bridge_watch_*` tools that are already one operation per tool. MCP splits the
action enums into one tool per operation, because MCP clients discover, annotate and
validate tools individually: an action enum hides 18 operations behind one name, cannot
carry per-operation annotations, and makes every call pay for the union of all arguments.
The watch tools keep their shape and change only naming (`pollIntervalMs` →
`poll_interval_ms`), scope and delivery.

Underneath, each MCP tool calls the same manager method as its DSH counterpart. The table
records the surface change and the reason, so an agent moving between the two does not
assume identical behavior. None of the upstream verbs is a DSH tool today (section 6.7);
"nearest DSH surface" below is the generic call an agent has to construct. Three classes
appear:

* **Split, same behavior** — the action name becomes the tool name; arguments are narrowed
  and typed; annotations are per operation.
* **Changed behavior** — the shared runtime forces new rules: `vbridge_stop` refuses while other
  agents are active, admin operations require the `admin` scope instead of a DSH permission
  card, and some DSH action pairs are merged.
* **New verb, no DSH equivalent** — the upstream-parity domain verbs and `vbridge_ciw`.

| MCP tool | Nearest DSH surface | Difference and why |
| --- | --- | --- |
| `vbridge_status` | `runtime action=status` | Action enum removed; `sections` narrows the payload so an external agent does not pay for the whole state. |
| `vbridge_connections` | `runtime action=connections` | Same data; connection editing is not an argument here. |
| `vbridge_instances` | `runtime action=instances` | Same; `connection` stays optional. |
| `vbridge_host_key` | `runtime action=host_key` | Same, read-only. |
| `vbridge_ping` | `runtime action=ping` | Same. |
| `vbridge_test_connection` | `runtime action=test_connection` | Same. |
| `vbridge_setup_status` | `setup action=status` + `preflight` | Two DSH actions folded into one tool with `preflight?`; saves a round trip. |
| `vbridge_setup_diagnose` | `setup action=diagnose` | Same. |
| `vbridge_script_status` | `script action=status` | DSH returns formatted text; MCP returns the structured job snapshot so another agent can branch on `state`, with the CIW block kept separately. |
| `vbridge_script_list` | `script action=list` | Adds `limit`/`cursor`; DSH returns a text list. |
| `vbridge_api_describe` | `api action=describe` | Same three zoom levels; the `action` field disappears because the tool is the action. |
| `vbridge_start` | `runtime action=start` | Same behavior; `subInstance` becomes `sub_instance` (MCP naming) and `connection` is optional. |
| `vbridge_stop` | `runtime action=stop` | New conflict check on other agents' active actions and `force` (admin). DSH stop never refuses, which is unsafe when one runtime is shared. |
| `vbridge_restart` | `runtime action=restart` | Same new conflict check. |
| `vbridge_select_instance` | `runtime action=select_instance` | Same. |
| `vbridge_deploy_daemon` | `runtime action=deploy_daemon` | Same. |
| `vbridge_evaluate` | `api action=call client.execute_skill` | New fixed verb: DSH needs the call action, target, method and a description to run one SKILL expression; this is one call and matches upstream's `evaluate`. |
| `vbridge_api_call` | `api action=call` | `action` removed; `target` defaults to `client`; still the generic escape hatch. |
| `vbridge_script_run` | `script action=run` | Same; `code`/`path` exclusivity is schema-enforced instead of a runtime error; `description` stays required. |
| `vbridge_script_cancel` | `script action=cancel` | Same. |
| `vbridge_trust_host` | `runtime action=trust_host` | Same fingerprint requirement; the `admin` scope replaces the DSH approval card. |
| `vbridge_save_connection` | `runtime action=save_connection` | `connectionConfig` becomes `config`; admin scope; secret stays write-only. |
| `vbridge_delete_connection` | `runtime action=delete_connection` | Same. |
| `vbridge_setup_install` | `setup action=install` / `update` | The two DSH actions are the same operation here, so MCP has one tool; `recreate`, `confirm` and `wait_ms` are unchanged. |
| `vbridge_setup_configure` | `setup action=configure` + `set_source` | Merged: `settings` and `source` are optional per call. |
| `vbridge_clear_cache` | `setup action=clear_cache` | Same. |
| `vbridge_list_libraries` | `api action=call client.library.list` | New fixed verb for upstream parity; DSH needs the generic call plus the method name. |
| `vbridge_list_cells` | `api action=call client.execute_skill` | New fixed verb; no typed cells method exists (`client.library.get` returns only name, path and technology), so the DSH route is a raw `ddGetObj` SKILL expression. |
| `vbridge_check_schematic` | `api action=call client.schematic.check_and_save` | New fixed verb; a typed schema prevents malformed schCheck calls. |
| `vbridge_screenshot` | `api action=call client.screenshot` | New fixed verb that returns an image block; the DSH `api` tool returns text/JSON only. |
| `vbridge_simulate` | none (script job or `spectre` call) | New fixed verb with a bounded timeout; DSH would need a script job or a raw API call. |
| `vbridge_read_waveform` | none (PSF parser via script) | New fixed verb returning stats plus an image; DSH has no waveform verb. |
| `vbridge_search_docs` | `api action=call client.search_docs` | New fixed verb; same underlying call. |
| `vbridge_lookup_skill` | `api action=call client.find_skill` | New fixed verb; saves the caller from guessing the target and method. |
| `vbridge_describe_skill` | `api action=call client.find_skill` | Same; upstream also resolves description through the same finder. |
| `vbridge_load_file` | `api action=call client.load_il` | New fixed verb; one path argument instead of a generic call or a SKILL `load(...)`. |
| `vbridge_ciw` | none | New: DSH only attaches CIW output to API/script results; an external agent needs an explicit read to diagnose a quiet failure. |
| `vbridge_task_submit` | `virtuoso_bridge_watch_submit` | Same arguments in snake_case; over MCP a checker `path` must be absolute. DSH wakes the submitting session with a follow-up; MCP returns the brief to the caller instead. |
| `vbridge_task_list` | `virtuoso_bridge_watch_list` | Same. |
| `vbridge_task_status` | `virtuoso_bridge_watch_status` | Same. |
| `vbridge_task_cancel` | `virtuoso_bridge_watch_cancel` | Same. |
| `vbridge_task_briefs` | `virtuoso_bridge_watch_briefs` | Same; the lease owner is the MCP session instead of a DSH agent. |
| `vbridge_task_ack` | `virtuoso_bridge_watch_ack` | Same. |
| `vbridge_task_wait` | none | New: a DSH session is woken by the plugin, so it needs no long-poll; an MCP client holds this call until a brief exists or `wait_ms` elapses. |
| `vbridge_task_sweep` | `virtuoso_bridge_watch_sweep` | Same. |
| `vbridge_task_notify` | `virtuoso_bridge_watch_notify` (`show`/`run`) | MCP adds `configure`, which is `admin`-scoped because it stores a program to start on this machine; the DSH tool deliberately cannot configure it. |

### 5.5 Deliberately omitted actions

The DSH tools expose more actions than the MCP surface. These are left out of v1 on
purpose:

| DSH capability | Why not a tool |
| --- | --- |
| `runtime action=list` | `vbridge_status` already lists runtimes. |
| `runtime action=detect_shell` | Configuration helper; belongs to the dashboard. |
| `runtime action=orphans`, `stop_orphan` | Rare, destructive, needs the dashboard's context. Document the CLI/dashboard path. |
| `setup action=preflight` | Folded into `vbridge_setup_status {preflight:true}`. |
| `setup action=set_source` / `configure` split | Merged into `vbridge_setup_configure`. |
| `setup action=caches` | `vbridge_setup_status` reports cache sizes; clearing is `vbridge_clear_cache`. |
| Per-op schematic verbs (`add_part`, `add_wire`, ...) | The plugin's Python schematic API is richer; `vbridge_api_call`/`vbridge_script_run` reach it. Adding five thin verbs would drift from upstream. |
| PDK filesystem tools | Server-local FS semantics do not match the plugin's remote-first model; use scripts or the upstream adapter. |

### 5.6 Output and error contract

* Text content: a one-line verdict (`OK`, `WAITING`, `FAILED: <message>`)
  followed by the compact payload. `structuredContent` carries the machine-readable
  form; tools that return lists declare an `outputSchema`.
* CIW diagnostics: appended to text and mirrored in
  `structuredContent.ciw = {warnings, errors, other, lines, truncated}`. Capture stays
  best-effort and never fails a tool.
* Truncation: 256 KiB text, 128 KiB structured. Full payloads go to the existing results
  cache; the response includes `full_result_path` and keeps recovery metadata intact
  (request id, runtime id, action id). Never truncate the fields needed to reconcile an
  unknown outcome.
* Errors: `isError: true` plus
  `structuredContent = {outcome: "failed" | "unknown", code, message, hint?, retryable,
  next_action, runtime?, request_id?}`. `outcome: "unknown"` means "do not resubmit;
  inspect `vbridge_status` and the request metadata first".
* Images: `{type:"image", mimeType:"image/png", data:...}` plus the saved path, never
  instead of it.
* Pagination: `cursor` in, `nextCursor` out, page size 50, for connections,
  instances, scripts and any future list.

### 5.7 Resources

| URI | Content | Notes |
| --- | --- | --- |
| `virtuoso://status` | JSON runtime/daemon/instance summary | same URI as upstream, different payload |
| `virtuoso://state` | Full redacted manager state | dashboard-equivalent |
| `virtuoso://connections` | Redacted profiles | no secrets |
| `virtuoso://tasks` | Watch tasks of every connection with their brief state, plus the pending-brief count | needs a task watcher |
| `virtuoso://runtime/{runtime}` (template) | One runtime snapshot | |
| `virtuoso://tasks/{taskId}` (template) | One watch task with its recent samples and briefs | needs a task watcher |
| `skill://{skill}/{path}` (template) | Installed SKILL.md and references | same scheme as upstream; each installed `SKILL.md` is also listed by name |
| `docs://agent-workflows` | `references/agent-workflows.md` | Maestro/dialog/watch recipes |

Reads are confined to the resolved `instructionsDir` (prefix check, no `..`),
2 MB per file, and never expose credentials.

### 5.8 Prompts

| Prompt | Arguments | What it encodes |
| --- | --- | --- |
| `schematic-bringup` | `lib`, `cell` | status -> start -> check -> screenshot -> fix PDK callbacks -> re-check |
| `spectre-run` | `netlist`, `mode?` | start -> simulate -> read waveform; lean save guidance |
| `maestro-long-run` | `session` | run through the bridge Maestro API, poll with a script job, read only on confirmed completion — no MCP-side runner |
| `connection-bringup` | `connection` | host key -> human trust -> start -> status; includes the CIW load-line step |
| `simulation-watch` | `connection` | submit a `wait_for_simulation` watch, hold `vbridge_task_wait`, read the brief, ack it — no polling loop |

Prompt text is static and versioned with the server; it never interpolates untrusted
content beyond the declared arguments.

### 5.9 Skills extension

Same shape as upstream's extension capability: the server advertises
`io.modelcontextprotocol/skills` with `directoryRead: false` and exposes the installed
skills through the resource layer — every `instructionsDir/skills/<name>/SKILL.md` is
listed as `skill://<name>/SKILL.md`, and the `skill://{skill}/{path}` template reads one
file under the same confinement rules as the other resources. There is no separate
`skills/list` or `skills/get` method, so an agent that already knows the `skill://` URIs
keeps working when it moves from upstream's server to this one.

### 5.10 Protocol behavior details

* `tools/list`, `resources/list` and `prompts/list` are paginated (page size 50, base64url
  offset cursor) and filtered by profile and scope; tools keep registry order. A session
  that `initialize` detected as `handles` sees `vbridge_task_submit` with
  `execution.taskSupport: "required"`, and only the retrieval tools of its own delivery
  method.
* Unknown methods, tools and arguments are rejected before a handler runs: `-32601` for a
  method, `-32602` for an unknown tool, a scope the token lacks, an argument error (the
  list is in `data.errors`) or a task-augmented call on a tool that does not support it.
  Tool names are stable, so no alias table was needed.
* **Tasks extension (2025-11-25).** `tools/call` with `params.task` on `vbridge_task_submit`
  answers at once with `{task: {taskId, status, createdAt, lastUpdatedAt, ttl,
  pollInterval?}}` and runs the submit in the background; `tasks/get`, `tasks/result`,
  `tasks/cancel` and `tasks/list` operate on that handle, every task response carries
  `_meta['io.modelcontextprotocol/related-task']`, and `tasks/result` holds up to five
  minutes before returning `-32000` with `retryAfterMs`. An unknown id and another token's
  id answer alike, so a task id is not probeable; a handle expires after its TTL (default
  24 h, max 7 d) and is dropped when the token is revoked.
* **Notification stream.** A `GET` with `Accept: text/event-stream` and a session header
  pushes `notifications/tasks/status` for the handles of that token, and only when the
  status or its message changed.
* `notifications/initialized`, `notifications/cancelled`, `notifications/progress` and
  `notifications/message` are accepted and never answered; `ping` returns an empty result.
* An unsupported protocol version is answered with the server default (`2025-11-25`)
  instead of an error, and `server/discover` lists the supported versions.

---

## 6. Comparison with the upstream virtuoso-bridge-lite MCP adapter

Upstream ships an optional stdio server: `virtuoso-bridge-lite/mcp_server.py`,
documented in `virtuoso-bridge-lite/mcp/README.md`, tested by
`virtuoso-bridge-lite/tests/test_mcp_adapter.py`, with a protocol fixture at
`virtuoso-bridge-lite/tests/fixtures/mcp/2026-07-28.schema.json`.

### 6.1 Capability matrix

| Dimension | Upstream MCP adapter | Proposed plugin MCP server |
| --- | --- | --- |
| Transport | stdio only, line-delimited JSON-RPC | Streamable HTTP only |
| Process model | Spawned per client; each process owns its client/tunnel/daemon | One server inside DSH; all clients share one runtime |
| Runtime ownership | Upstream env vars; opens its own tunnel unless told otherwise | Plugin's managed tunnel/daemon/venv/workers |
| Setup install | `startup` shells out to `virtuoso-bridge start` | `vbridge_setup_install` + `vbridge_setup_status`/`diagnose` |
| Connection profiles | None (environment only) | Full CRUD, host/jump/role fields, write-only secrets |
| Host-key trust | Not exposed | `vbridge_host_key` + explicit `vbridge_trust_host` |
| Instance selection | Not exposed | `vbridge_instances` + `vbridge_select_instance` (auto sessions) |
| Daemon deploy | Only via `startup` | `vbridge_deploy_daemon` with the CIW load line |
| Generic SKILL | `evaluate` | `vbridge_evaluate` (same semantics) |
| Generic Python | None | `vbridge_api_call` + `vbridge_script_run` (batched, venv, workers) |
| API introspection | None (fixed tools) | `vbridge_api_describe` (three zoom levels) |
| Curated domain verbs | 26 tools | 11 in `extended`; the rest reachable generically |
| Script jobs | None | `vbridge_script_run/status/list/cancel` |
| Watch tasks | None | `vbridge_task_*` over the plugin's durable ledger; a brief is claimed or waited for, never pushed into a foreign session |
| Task handles | Not exposed | `tasks/get|result|cancel|list` on a task-augmented `vbridge_task_submit`, bound to the calling token |
| Server-to-client stream | Not exposed | `GET` with `Accept: text/event-stream` delivering `notifications/tasks/status` |
| Out-of-band notifier | None | admin-scoped `vbridge_task_notify`: argv array, absolute `argv[0]`, no shell, brief over stdin or a file |
| CIW diagnostics | Returned inside tool payloads | Attached to every call + `vbridge_ciw` |
| Resources | `virtuoso://status`, `skill://...` | same plus state/connections/runtime/tasks/docs |
| Prompts | 3 | 5 (3 workflows + connection bring-up + simulation watch) |
| Skills extension | Yes | Yes, same extension and URI scheme |
| Auth | None (process privilege) | Bearer token, loopback, readOnly/standard/admin scopes |
| Multi-agent attribution | None | Dashboard activity per MCP client |
| Rate limits | Per-tool in-process | Per-token, same shape |
| Protocol versions | 2026-07-28, 2025-11-25, 2024-11-05 | 2025-11-25, 2024-11-05 (`server/discover` lists both) |
| DSH dependency | None | DSH must be running |

### 6.2 Tool-by-tool mapping

| Upstream tool | Plugin MCP equivalent | Decision |
| --- | --- | --- |
| `status` | `vbridge_status` (+ `vbridge_ping`, `vbridge_setup_status`) | Superset; plugin adds setup/instance/dialog/agent state |
| `startup` | `vbridge_setup_install` -> `vbridge_deploy_daemon` -> `vbridge_start` | Split by concern; still requires the human CIW load line |
| `evaluate` | `vbridge_evaluate` | Exact parity (name, 64k cap, timeout bounds) |
| `search_docs` | `vbridge_search_docs` (extended) | Parity; also reachable via `vbridge_api_call` |
| `list_libraries` | `vbridge_list_libraries` (extended) | Parity |
| `list_cells` | `vbridge_list_cells` (extended) | Parity |
| `check_schematic` | `vbridge_check_schematic` (extended) | Parity (schCheck + dbSave + diagnostics) |
| `screenshot` | `vbridge_screenshot` (extended) | Parity; image block + path |
| `simulate` | `vbridge_simulate` (extended) | Parity for one netlist |
| `simulate_many` | — (use `vbridge_script_run` with a parallel loop) | No new batch runner in the plugin |
| `read_waveform` | `vbridge_read_waveform` (extended) | Parity for local/workspace PSF |
| `lookup_skill` | `vbridge_lookup_skill` (extended) | Parity |
| `describe_skill` | `vbridge_describe_skill` (extended) | Parity |
| `load_file` | `vbridge_load_file` (extended) | Parity |
| `new_schematic` | `vbridge_api_call client.schematic.create` | Generic; no thin verb |
| `add_part` | `vbridge_api_call client.schematic.*` | Generic |
| `add_pin` | `vbridge_api_call client.schematic.*` | Generic |
| `add_wire` | `vbridge_api_call client.schematic.*` | Generic |
| `build_schematic` | `vbridge_api_call client.schematic.*` or `vbridge_script_run` | Generic; the Python API is richer |
| `run_test` | `vbridge_api_call` Maestro API + existing Maestro jobs | No MCP-side job runner by design; a long run is watched with `vbridge_task_submit` |
| `test_results` | `vbridge_api_call` Maestro reader | Same reason |
| `check_netlist` | `vbridge_script_run` over the netlist skill script | It is a skill script, not a bridge API |
| `capture_session` | `vbridge_api_call client.snapshot` (v2 may add a verb) | Generic in v1 |
| `list_pdk` | — (use `vbridge_script_run` with the `pdk.*` helpers) | Server-local FS semantics do not match the remote-first runtime |
| `search_pdk` | — (same) | Same |
| `describe_pdk` | — (same) | Same |
| — | `vbridge_connections`, `vbridge_host_key`, `vbridge_trust_host`, `vbridge_instances`, `vbridge_select_instance`, `vbridge_deploy_daemon`, `vbridge_save_connection`, `vbridge_delete_connection`, `vbridge_setup_*`, `vbridge_clear_cache`, `vbridge_script_*`, `vbridge_api_describe`, `vbridge_api_call`, `vbridge_ciw`, `vb_task_*` | Plugin-only; no upstream equivalent |

### 6.3 Where the two surfaces genuinely differ

1. **Ownership.** Upstream's tools assume "this process is the bridge". The plugin's tools
   assume "this profile has one bridge, and you are one of several callers". That is why
   `vbridge_stop` needs a conflict/force model, `vbridge_status` reports attached agents, and
   `vbridge_start` can return `waiting`/`needs-trust` rather than a ready session.
2. **Granularity.** Upstream pre-bakes 26 domain operations because it has no reflective
   API. The plugin already ships a reflective surface (`describe`/`call`) plus a
   Python runner, so MCP should expose that power instead of re-encoding every verb. The 11
   extended verbs exist where agents repeatedly need a fixed, safe contract.
3. **Environment.** Upstream's PDK tools read the *server process's* filesystem; the
   plugin's runtime is usually remote. Copying those tools would produce a misleading local
   view.
4. **Security boundary.** Upstream is protected by stdio process ownership. An HTTP MCP
   endpoint is reachable by any local process, so the plugin needs a token + scope + audit
   story that upstream does not have.
5. **Long-horizon work.** Upstream's tools answer inside the call, so an agent that must
   wait polls. The plugin keeps a durable ledger per connection that outlives every
   session and process restart: an MCP client submits a watch, the plugin samples on its
   own timer, and the brief is claimed, waited for or fetched through a task handle. A
   token can never wake a DSH session it does not own.

### 6.4 What to adopt from upstream

* Protocol version negotiation through `initialize` and `server/discover`. Upstream's
  `-32022` rejection was not adopted: an unsupported version is answered with the server
  default, and `2026-07-28` is not implemented.
* `resultType` + `_meta.serverInfo` + TTL/cache-scope conventions where they do
  not confuse plain clients.
* Accurate MCP annotations on every tool.
* Pagination cursors, per-tool rate limits, and text/structured truncation that preserves
  recovery metadata.
* The skills extension and the `skill://` URI scheme.
* Image blocks that keep the saved path alongside the image.
* "Never replay a mutation after a timeout" error guidance.
* The same `evaluate` name and semantics.

### 6.5 What to deliberately not adopt

* stdio-only transport and per-client process ownership.
* Bundling environment setup into a single `startup` tool.
* Local-filesystem PDK tools as MCP verbs.
* A second rate/job engine inside the protocol layer (reuse the token limiter and the
  plugin's existing job store).
* Upstream's full 26-tool surface as the plugin's primary interface (see section 6.3.2).

### 6.6 Coexistence

* Tool names cannot collide: this server prefixes `vb_` and is registered under its own
  server key (`vbridge-dsh`).
* **Do not point both servers at the same CIW by default.** Upstream's adapter opens its own
  tunnel and daemon; the plugin owns a tunnel and a daemon for the same fixed port. Two
  managers can fight over the port, the daemon token and the daemon setup directory.
* Recommended deployments:
  1. **Plugin only** (DSH users) — full lifecycle, one runtime.
  2. **Upstream only** (CI, non-DSH machines, scripted agents that already configure
     `VB_*` env) — 26 domain tools, no plugin dependency.
  3. **Both, compat mode** (optional, later) — generate an upstream config that points at
     the plugin's tunnel (`VB_LOCAL_PORT`, loopback daemon host, the connection env
     from `envForProfile`) and disable upstream's own start path. This needs a spike to
     verify token handling and restart behavior before it is documented.

### 6.7 What DSH agents can see today

The comparison above is about server surfaces. This is what an agent inside DSH actually
has, checked in the plugin source and the installed instruction copy.

**No static exposure of upstream.** DSH registers twelve tools of its own: the four action
tools (`virtuoso_bridge_runtime`, `virtuoso_bridge_api`, `virtuoso_bridge_script`,
`virtuoso_bridge_setup`) and the eight `virtuoso_bridge_watch_*` tools. Upstream's
`mcp_server.py` is shipped in the npm `files` list but is never registered or launched, and
the plugin's own endpoint in `lib/mcp/` is a separate HTTP surface that a DSH agent never
sees as a tool. The plugin prompt section lists the plugin tools, the API targets and the
skill directory, never the 26 upstream verb names. The installed instructions copy contains
`skills/`, `references/agent-workflows.md`, `README.md` and `AGENTS.md`; it does not
contain `mcp/README.md`, and nothing in it names the upstream tools.

**Reachability is indirect.** Of the 26 upstream verbs:

* 14 are reachable through `virtuoso_bridge_api action=call` (for example `evaluate` →
  `client.execute_skill`, `list_libraries` → `client.library.list`, `check_schematic` →
  `client.schematic.check_and_save`, `run_test` → `client.maestro.run_and_wait`, `load_file`
  → `client.load_il`). Two of these are split rather than one call: `status` is `vbridge_status`
  plus `spectre.check_license`, and `startup` is setup, deploy and start. `simulate` and
  `simulate_many` only use the sidecar's pre-built simulator defaults unless a script
  constructs a new `SpectreSimulator`.
* 2 are generic-only: `list_cells` needs an `execute_skill` `ddGetObj` expression because
  `client.library.get` returns only name, path and technology; `read_waveform` needs the
  undocumented `module:virtuoso_bridge.spectre.parsers` target or a script.
* 7 are script-only: `new_schematic`, `add_part`, `add_wire`, `add_pin` and
  `build_schematic` (the editor is a context manager, not a stateless call),
  `check_netlist` (the netlist skill runs a subprocess), and `capture_session` (CLI
  snapshot or module function).
* 3 more are script-only: `list_pdk`, `search_pdk` and `describe_pdk` run inside a
  `virtuoso_bridge_script` job through `runtime/vb_pdk.py` (also `pdk.*`), which reads the
  filesystem of the machine running the script, not a remote host.

**Awareness is discoverable, not named.** The API tool's description tells the agent it can
`describe` any target; the skill references name many of the methods above
(`client.library.list`, `client.search_docs`, `client.find_skill`,
`client.maestro.run_and_wait`, `check_and_save`, `run_simulation`/`run_parallel`,
`read_psf_ascii`, `client.load_il`, `execute_skill`), and `references/agent-workflows.md`
names the Maestro, dialog and watch calls. But no DSH context names the upstream tools, and
an agent that never calls `describe` or loads the skill sees only the four action tools and
the eight watch tools.

**Consequence for this plan.** The 11 extended verbs are additive, not duplicates: they give
other agents a named, typed surface for capabilities DSH reaches only generically. They also
mean the two surfaces will diverge in discoverability unless the skill or prompt names the
new operations.

---

## 7. Implementation plan

The phases below are the plan of record. The shipped layout differs in a few places: the
error helpers live in `lib/mcp/protocol.js`, redaction and the extended verbs live in
`lib/mcp/handlers.js`, no alias table or live smoke script was needed, and the watch tasks
(`lib/watch/`, `vbridge_task_*`) were added after Phase 2. The file map at the end of this
section lists what exists.

### Phase 0 — protocol kernel (1–2 sessions)

Files: `lib/mcp/protocol.js`, `lib/mcp/registry.js`, `lib/mcp/errors.js`,
`lib/mcp/validate.js`, `tests/mcp-protocol.test.mjs`,
`tests/mcp-registry.test.mjs`.

* JSON-RPC parse/validate/frame, batch, notifications,
  `-32700/-32600/-32601/-32602/-32603/-32022`.
* Version negotiation: `initialize` for 2025-11-25/2024-11-05;
  `server/discover` for 2026-07-28; legacy fallback behavior copied from upstream.
* Registry: definitions, profiles, aliases, scope filter, compact JSON-Schema-subset
  validator (no dependency).
* Acceptance: malformed-input tests, version matrix, `tools/list` validity, scope filter.

### Phase 1 — HTTP endpoint and auth (1–2 sessions)

Files: `lib/mcp/server.js`, `lib/mcp/auth.js`,
changes in `index.js`, `lib/http.js` (route delegation), `lib/store.js`
(settings), `client.js` (settings page controls), tests `mcp-http.test.mjs`,
`mcp-security.test.mjs`.

* Route registration next to the dashboard route; loopback peer check; token verify; rate
  limits; sessions/TTL; 202 for notifications; SSE only when requested.
* Acceptance: curl smoke, auth matrix, cross-origin rejection.

### Phase 2 — core tools (2–3 sessions)

Files: `lib/mcp/handlers.js`, `lib/mcp/redact.js`,
`tests/mcp-core-tools.test.mjs`.

* 35 core tools with redaction and error mapping; agent attribution
  (`mcp:<client>/<session>`); CIW block formatting reused from `lib/ciw-output.js`;
  results-cache paths reused.
* Conflict model for `vbridge_stop` (active agents) and `force`.
* Acceptance: stub-manager tests per tool, one live smoke (status -> start -> evaluate
  `1+1` -> script -> stop), dashboard shows the MCP client.

### Phase 3 — resources, prompts, skills (1 session)

Files: `lib/mcp/resources.js`, `lib/mcp/prompts.js`, tests.

* Confined resource reads, templates, skills extension, five prompts.
* Acceptance: traversal tests, size caps, prompt rendering.

### Phase 4 — extended domain verbs (2–3 sessions)

Files: `lib/mcp/domain.js`, tests + live smoke.

* Verify each mapping against `vbridge_api_describe` on a live runtime before shipping.
* `vbridge_simulate`/`vbridge_read_waveform` with image blocks and structured stats;
  `vbridge_screenshot` writes to the results cache.
* Acceptance: list/check/screenshot smoke; others stub-tested; no invented method names.

### Phase 5 — docs, site, packaging (1 session)

* `docs/mcp-server.md` (user guide), a section in `docs/plugin-guide.md`, README
  tool table, `site/` page(s) (English + zh-CN if the site is shipped),
  `cordis.patch.yml` defaults (`mcp.enabled: false`, `mcp.profile: core`,
  `mcp.scope: readOnly`), `package.json` `files`. The planned `scripts/mcp-smoke.mjs`
  was not shipped; the suite is stub-based.
* Acceptance: `node --check` list, full `node --test tests/*.test.mjs`,
  `check-site`/`check-site-terms`, `check-no-private-data`,
  `npm pack --dry-run`.

### File map

| File | Purpose |
| --- | --- |
| `lib/mcp/protocol.js` | JSON-RPC framing, versions, errors, pagination, task shapes |
| `lib/mcp/registry.js` | tool definitions, profiles, scope filter |
| `lib/mcp/validate.js` | compact schema validator (no dependency) |
| `lib/mcp/server.js` | HTTP route, sessions, rate limits, task handles, notification stream |
| `lib/mcp/auth.js` | token create/salt/hash/verify |
| `lib/mcp/handlers.js` | tool -> manager/setup/watcher mappings, redaction, extended verbs |
| `lib/mcp/resources.js` | resources + templates + installed skills |
| `lib/mcp/prompts.js` | five prompts |
| `lib/watch/*.js` | ledger, scheduler, checker, predicates, stale check, wake, notifier |
| `runtime/watch_probe.py` | resource metric probe behind `wait_for_resource` |

---

## 8. Test plan

| Layer | Tests |
| --- | --- |
| Protocol | framing, batch, notifications, unknown method, invalid params, version negotiation, 202 responses |
| Registry | unique names, schema validity, hints/scope consistency, profile and scope filtering, pagination |
| HTTP | auth missing/bad/revoked, loopback-only, cross-origin rejection, body cap, session TTL, notification-stream framing |
| Tools | stub-manager tests per tool; error mapping; redaction; conflict on `vbridge_stop`; `force` |
| Watch | ledger durability and leases, scheduler timing with injected clocks, checker contract, predicates, stale check, wake, notifier, DSH tools, MCP pull and long-poll, task handles, stream |
| Domain | mapping table snapshot; argument parity with upstream where names match |
| Security | scope matrix, secret never in output, resource traversal, token not in logs/state |
| Contract | not automated: `tools/list` is not validated against upstream's `2026-07-28` fixture, because this server does not implement that version |
| Live | not automated; a real client against a running DSH is verified by hand |

The existing suite stays authoritative: `node --test tests/*.test.mjs` plus the development
checks in `docs/plugin-guide.md`. MCP tests need neither Python nor a live server;
`tests/watch-probe.test.mjs` runs the resource probe with a plain interpreter when one is on
`PATH` and skips otherwise.

---

## 9. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| An MCP agent stops or restarts the runtime under a DSH agent | `vbridge_stop` conflict on active actions; `force` is admin; annotations; dashboard activity |
| Token copied into a shared dotfile or logs | copy-once token, revoke button, never log; treat the copied client config as a credential |
| Long tools outlive client timeouts | return job ids/pending for install and scripts; a long wait belongs in a watch task or a task handle; never auto-retry |
| DSH not running when an MCP client connects | loopback connection refused; the copied config is inert until DSH starts, and the guide documents the error |
| Two MCP servers (upstream + plugin) fight over port/daemon | `vb_` prefix, coexistence guidance, no auto-config of both |
| Schema drift between DSH tools and MCP handlers | handlers call the same manager methods; per-tool tests; optional later extraction of shared action functions |
| Windows loopback/permission quirks | test `::1`/`::ffff:127.x`, treat file modes as best-effort, never rely on them for auth |
| Protocol churn | version adapter isolated in `protocol.js`; pin supported versions |
| Arbitrary-code scope surprise | one-sentence warning next to the scope selector; default `readOnly` |
| A brief is treated as an authorization, or wakes a session that does not own it | briefs carry no credentials and never authorize remote cancellation; a token claims only its own connection's briefs, handles are token-bound, and nothing wakes a DSH session the token does not own |
| The notifier starts a program an attacker chose | `admin` scope only, argv array with an absolute `argv[0]`, `shell: false`, no interpolation, and the brief never on the command line |

---

## 10. Open questions

1. Does this DSH version expose a service for registering MCP servers directly? The plugin
   currently injects `tools`, `webServer`, `skills`, `systemPrompt`,
   `credentials`, `userQuestions` and `workingDirectory`. If a registration
   service exists, `lib/mcp/registry.js` should be reusable behind it; the transport
   plan stays as the fallback.
2. Should the endpoint share the dashboard prefix and token, or live on a separate loopback
   listener? Current recommendation: same `webServer`, separate token and auth path.
3. Persistent token vs per-start token: persistent is required for copied client configs;
   rotation covers leakage. Confirm the credentials-store API can hold it.
4. Is SSE needed in v1 beyond progress? Resolved: the `GET` stream ships and carries
   `notifications/tasks/status` for the calling token's handles; a POST reply never turns
   into SSE.
5. `vbridge_read_waveform` local-path semantics: accept only workspace/local paths, or add a
   transfer step for remote PSF files? Start local-only, document it.
6. Compat mode (upstream server pointed at the plugin tunnel): does upstream honor the
   plugin's exported env for token and restart? Spike before documenting.
7. Should `vbridge_api_call` have a deny-list for obviously destructive methods under
   `standard`? A deny-list is false security; scopes and docs are the boundary for now.

---

## 11. Acceptance checklist

- [ ] A local MCP client can list tools over HTTP without DSH-specific knowledge.
- [ ] A Streamable HTTP MCP client can complete status -> start -> evaluate -> stop.
- [ ] All MCP calls appear in the dashboard with client attribution.
- [ ] At matching scope, `readonly` lists 11 tools, `core` 35, `extended` 46; no tool
      can exceed its scope.
- [ ] `vbridge_stop` refuses while another agent is active unless `force`.
- [ ] Every response with an unknown outcome carries request metadata and a "do not retry"
      instruction.
- [ ] No secret appears in any response, resource, log or state snapshot.
- [ ] A watch submitted over MCP outlives the session, and its brief is claimable with
      `vbridge_task_briefs`/`vbridge_task_wait` or through a task handle; a brief never authorizes
      cancelling anything on the server.
- [ ] A token cannot read another token's task handle, and no MCP call wakes a DSH session
      it does not own.
- [ ] The notifier is configurable only at `admin` scope and never receives the brief on
      its command line.
- [ ] Shared tool contracts match upstream for `evaluate`, `list_libraries`,
      `list_cells`, `check_schematic`, `screenshot`, `simulate`,
      `read_waveform`, `search_docs`, `lookup_skill`,
      `describe_skill`, `load_file`.
- [ ] `node --test tests/*.test.mjs`, the `node --check` list, site checks and
      `npm pack --dry-run` pass.
- [ ] The guide explains that plugin MCP and upstream MCP should not both own the same CIW.

---

## 12. Grounding

The tool list and comparison above were derived from the repository at the pinned submodule:

* `lib/tools.js` — the four DSH action tools and their 33 actions (schemas at 528, 720,
  804, 1140), the eight `virtuoso_bridge_watch_*` tools (899–1138) and the prompt section
  at 1254.
* `lib/manager.js` — public manager surface (`callApi` 2712, `describeApi` 2754,
  `runScript`/`getScript`/`listScripts`/`cancelScript`, connection/instance/deploy methods).
* `lib/watch/*.js` and `runtime/watch_probe.py` — the ledger, scheduler, checker contract,
  predicates, stale check, wake, notifier and resource probe behind `vbridge_task_*`.
* `lib/http.js` — dashboard endpoints, token auth and same-origin policy.
* `runtime/vb_sidecar.py` — sidecar methods (`status`, `describe`, `call`, `ciw`, `dialogs`,
  `working_dir`, and the rest).
* `docs/plugin-guide.md` — tool documentation, security notes, development checks.
* `virtuoso-bridge-lite/mcp_server.py` — 26 tool definitions (`_tool_defs`, 265–441),
  aliases (1505), resources (1553), prompts (1595), skills extension (1630), protocol
  versions (1688–1728).
* `virtuoso-bridge-lite/mcp/README.md` — upstream adapter behavior and limitations.
* `virtuoso-bridge-lite/tests/fixtures/mcp/2026-07-28.schema.json` — protocol fixture to
  reuse for contract tests.

All manager and sidecar names are taken from those sources; the extended verbs still need a
live `vbridge_api_describe` verification before implementation (section 7, Phase 4).
