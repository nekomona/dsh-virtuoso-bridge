# Exposing the Virtuoso Bridge plugin as an MCP server

**Status:** implemented · **Date:** 2026-12-12 · **Scope:** local agents on the same machine

This document specifies the implemented MCP interface for `@nekomona/dsh-virtuoso-bridge`, lists the
tools it would expose, and compares that surface with the optional MCP adapter that ships
inside upstream `virtuoso-bridge-lite` (`mcp_server.py`, tool definitions at
`virtuoso-bridge-lite/mcp_server.py:265`).

---

## 1. Summary

The plugin already exposes the bridge to DSH agents through four tools
(`virtuoso_bridge_runtime`, `virtuoso_bridge_api`, `virtuoso_bridge_script`,
`virtuoso_bridge_setup`) and keeps one process-wide runtime — SSH tunnel, remote daemon,
venv, script workers — alive across every conversation and subagent.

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

* **26 core tools** — state, lifecycle, setup, connections, and generic execution
  (`vb_evaluate`, `vb_api_call`, `vb_script_run`), i.e. the plugin's
  differentiators;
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
  37-tool registry, resources, prompts, sessions, token hashing, rate limits and
  the readOnly/standard/admin scopes.
* **Settings panel** — the **MCP server** card enables the endpoint, selects the
  profile and scope, rotates or revokes the token, shows the one-time client
  configuration and closes sessions.
* **Tests** — `tests/mcp-*.test.mjs` and `tests/pdk.test.mjs` cover the protocol,
  registry, server, settings and PDK discovery.

### Configuring the server

1. Open **Virtuoso Bridge** in the left sidebar and find **MCP server**.
2. Press **Enable**, then choose a tool profile (`readonly`, `core`,
   `extended`) and an authorization scope (`readOnly`, `standard`,
   `admin`).
3. Press **Create / rotate token**; copy the token and the generated client
   configuration while they are shown. The token is stored hashed and cannot be
   shown again.
4. Paste the configuration into the MCP client. The endpoint is
   `http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp` with an
   `Authorization: Bearer <token>` header.
5. Use the **Sessions** list to close clients, and rotate or revoke the token
   from the same card. A tool is listed only when both the profile and the scope
   allow it.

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
   infrastructure (`docs/plugin-guide.md:541`). No MCP-side job store, scheduler,
   dialog manager or simulation runner. `vb_script_run` reuses
   `manager.runScript`; Maestro and long simulations stay on the bridge APIs and the
   documented recipes.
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
* A second Maestro job runner, scheduler, or dialog automation surface.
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
 | lib/mcp/server.js   JSON-RPC, sessions, auth, rate limits, SSE       |
 |   +- lib/mcp/registry.js   schemas, annotations, scopes, aliases     |
 |        +- lib/mcp/handlers.js                                        |
 |             +- BridgeManager  <- the same instance the DSH tools use |
 |             |    +- configured SSH tunnel (or none for local)        |
 |             |    +- remote daemon --> Virtuoso CIW                   |
 |             |    +- sidecar: status/describe/call/ciw/dialogs        |
 |             |    +- script workers + script jobs                     |
 |             +- SetupManager: venv, source, instructions, caches      |
 +----------------------------------------------------------------------+
```

Consequences that shape the design:

* `vb_status` and the dashboard show MCP clients next to DSH sessions. Every call is
  attributed (`mcp:<client name>/<session>`) through the existing
  `startAction`/`attachAgent` path, so the right-hand runtime panel stays truthful.
* `vb_stop` affects every agent in the profile. It must say so, return a conflict when
  other agents have active actions, and require `force: true` (admin scope) to proceed.
* A client that disconnects does not cancel an in-flight bridge mutation. Cancellation is
  advisory (`notifications/cancelled` stops the wait, not the daemon request), matching
  upstream's "never replay a mutation" stance. `vb_script_run` has a real cancel via
  `vb_script_cancel`.

### 3.1 Transport

**Streamable HTTP.** Registered from `index.js` in the same
`ctx.inject(['webServer'])` block that registers `lib/http.js`:

* `POST /__dsh/virtuoso-bridge/mcp` — one JSON-RPC message or a batch; replies with
  `application/json`, or `text/event-stream` when the client accepts SSE for
  progress; notifications get `202 Accepted` and no body.
* `GET` — optional server-to-client SSE stream (progress, state changes). Not
  required for v1; implement behind a capability flag.
* `DELETE` — end an `Mcp-Session-Id` session.
* Sessions are optional: stateless calls work without a session header. A session is
  created only when the client asks for SSE/progress. Idle TTL 30 min, max 16 sessions.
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
    "vb-dsh": {
      "type": "http",
      "url": "http://127.0.0.1:<dsh-port>/__dsh/virtuoso-bridge/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

The token appears only in this explicit copy action. If DSH starts on a different port
later, copy the snippet again from the dashboard; there is no separate discovery file. The
copied snippet is a credential: keep the client config private, never commit it, and rotate
the token from the dashboard if it leaks.

---

## 4. Security model

### 4.1 Token and scope

* One MCP token per DSH profile, 32 random bytes, stored hashed in the settings store,
  rotated from the dashboard. Bearer header, constant-time comparison, never logged.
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
* Rate limits per token: 60 calls/min default, 6/min for `vb_start`/`vb_restart`,
  2/10 min for `vb_setup_install`, 20/min for `vb_simulate`, 30/min for
  `vb_evaluate`/`vb_api_call`/`vb_script_run`. A limit returns a structured
  `retry_after_ms`, not a generic error.

### 4.3 Secrets

* `vb_save_connection` takes `secret` write-only, forwards it to
  `manager.saveConnection`, and returns only `{created, updated, connection}`.
* `vb_connections` and the `virtuoso://connections` resource never include tokens,
  passwords, key material or `extraEnv` values that look secret.
* `vb_host_key` shows fingerprints; `vb_trust_host` requires the fingerprint as
  an argument and never auto-trusts. A changed key of a trusted type is still a conflict.
* Error text is redacted defensively: the existing `truncate`/state compaction helpers
  are reused, and handlers never echo `secret`.

### 4.4 Scope matrix

| Tool group | Minimum scope |
| --- | --- |
| `vb_status`, `vb_connections`, `vb_instances`, `vb_host_key`, `vb_ping`, `vb_test_connection`, `vb_setup_status`, `vb_setup_diagnose`, `vb_script_status`, `vb_script_list`, `vb_api_describe` | readOnly |
| `vb_start`, `vb_stop`, `vb_restart`, `vb_select_instance`, `vb_deploy_daemon`, `vb_evaluate`, `vb_api_call`, `vb_script_run`, `vb_script_cancel` | standard |
| `vb_trust_host`, `vb_save_connection`, `vb_delete_connection`, `vb_setup_install`, `vb_setup_configure`, `vb_clear_cache` | admin |
| Extended domain verbs | readOnly or standard as listed in section 5.3 |

---

## 5. MCP surface

### 5.1 Server identity

| Field | Value |
| --- | --- |
| `name` | `virtuoso-bridge-dsh` (distinct from upstream `virtuoso-bridge`) |
| `title` | Virtuoso Bridge (DSH-managed) |
| `version` | plugin version, plus build id |
| Protocol | `initialize` with `2025-11-25` and `2024-11-05`; `server/discover` for `2026-07-28` — the same set upstream advertises |
| Capabilities | tools, resources, prompts, skills extension `io.modelcontextprotocol/skills` (`directoryRead: false`) |
| Images | `image` content blocks for `vb_screenshot` and `vb_read_waveform` |

`initialize.instructions` (short, static, never built from client input):

> This server shares one managed bridge runtime with every DSH conversation. Call
> `vb_status` first. Mutations affect other agents; `vb_stop` requires
> `force`. A "waiting" runtime needs the printed `load("...")` line run in the
> CIW. Never retry a mutation after a timeout: read `vb_status` and the returned
> request metadata first.

### 5.2 Profiles

| Profile | Contents | Typical caller |
| --- | --- | --- |
| `readonly` | the 11 inspection tools | dashboards, reviewers, read-only agents |
| `core` (default) | 26 tools: inspection + lifecycle + setup + execution | coding agents |
| `extended` | core + 11 upstream-compatible domain verbs | agents doing schematic/layout/Spectre work |

The profile is a server setting, not a client argument, so a client cannot self-upgrade.
`tools/list` is filtered by both the profile and the token scope: a tool the caller may not
use is absent, never listed-then-rejected. A `readonly` profile at `readOnly` scope
lists exactly the 11 inspection tools.

### 5.3 Tool list

Legend — **Hints** are MCP annotations: `RO` readOnly, `D` destructive,
`I` idempotent, `OW` openWorld. **Map** is the manager/api call the handler reuses.

#### State and inspection (readOnly)

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vb_status` | Compact state: setup, connection, runtime, daemon, selected instance, dialogs, attached agents, active actions. Start here. | `connection?`, `wait_ms?`, `sections?[]` | RO, I, OW | `manager.getAgentState()` |
| `vb_connections` | Saved connection profiles, redacted. | `include_disabled?` | RO, I | `store.snapshot()` + `compactConnection` |
| `vb_instances` | Discover automatic-session daemons; shows the selected port and workdir. | `connection?`, `timeout_sec?` | RO, I, OW | `manager.listInstances()` |
| `vb_host_key` | Probe host keys and return fingerprints without connecting. | `connection?` | RO, I, OW | `manager.inspectHostKey()` |
| `vb_ping` | Round-trip the sidecar and report daemon health. | `connection?`, `runtime?` | RO, I, OW | `runtime.sidecar.request('status')` |
| `vb_test_connection` | SSH/auth reachability probe without starting a runtime. | `connection?` | RO, I, OW | `manager.testConnection()` |
| `vb_setup_status` | Venv, source mode, installed version; optional preflight. | `refresh?`, `preflight?` | RO, I | `manager.refreshSetup()` |
| `vb_setup_diagnose` | Readiness checks (python, venv, import, backends, source). | — | RO, I, OW | `manager.diagnose()` |
| `vb_script_status` | One script job snapshot, with the CIW block when settled. | `job_id`, `wait_ms?` | RO, I | `manager.getScript()` |
| `vb_script_list` | Recent script jobs. | `limit?`, `cursor?` | RO, I | `manager.listScripts()` |
| `vb_api_describe` | Describe the bridge API at three zoom levels. | `target?`, `method?`, `depth?` | RO, I, OW | `manager.describeApi()` |

#### Lifecycle (standard)

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vb_start` | Start or reuse the managed tunnel and daemon. Returns `running`, `waiting` (needs CIW load) or `needs-trust`. | `connection?`, `sub_instance?`, `work_dir?`, `wait_ms?` | D=false, I=false, OW | `manager.startRuntime()` |
| `vb_stop` | Stop the shared runtime. Refuses while other agents have active actions unless `force`. | `connection?`, `runtime?`, `force?` | D, I, OW | `manager.stopRuntime()` |
| `vb_restart` | Stop then start the same runtime. | as `vb_start` | D, I=false, OW | `manager.startRuntime({restart:true})` |
| `vb_select_instance` | Choose a discovered automatic-session port, optionally with its workdir. | `connection?`, `port` (required), `work_dir?` | D=false, I=false, OW | `manager.selectInstance()` |
| `vb_deploy_daemon` | Prepare/upload the daemon bootstrap and return the CIW load line. | `connection?`, `replace?` | D=false, I=false, OW | `manager.deployDaemon()` |
| `vb_evaluate` | Run one SKILL expression (max 64k chars). | `expr` (required), `timeout?` | D, I=false, OW | `callApi client.execute_skill` |
| `vb_api_call` | Call any public bridge Python API method; the generic escape hatch. | `target?`, `method`, `args?`, `kwargs?`, `timeout_sec?`, `description?` | D, I=false, OW | `manager.callApi()` |
| `vb_script_run` | Batched Python in the plugin venv; returns a job id when not settled. | `description`, `code?` xor `path?`, `connect?`, `timeout_sec?`, `wait_ms?` | D, I=false, OW | `manager.runScript()` |
| `vb_script_cancel` | Cancel a script job. | `job_id` | D=false, I, OW | `manager.cancelScript()` |

#### Configuration (admin)

| Tool | Description | Arguments | Hints | Map |
| --- | --- | --- | --- | --- |
| `vb_trust_host` | Trust one fingerprint the human confirmed. Never auto-trusts. | `connection?`, `fingerprint` (required), `sub_instance?` | D=false, I=false, OW | `manager.trustHost()` |
| `vb_save_connection` | Create or retarget a connection; secrets are write-only. | `config`, `secret?` | D=false, I=false, OW | `manager.saveConnection()` |
| `vb_delete_connection` | Delete a saved profile. | `connection` (required) | D, I | `manager.deleteConnection()` |
| `vb_setup_install` | Create/repair/update the venv; returns pending for long installs. | `recreate?`, `confirm?`, `wait_ms?` | D=false, I=false, OW | `manager.install()` |
| `vb_setup_configure` | Persist runtime defaults and the source selection. | `settings?`, `source?` | D=false, I=true | `manager.updateSettings/updateSource()` |
| `vb_clear_cache` | Clear one cache: `pip`, `sources`, `jobs`, `results`, `logs`. | `cache` (required) | D, I | `manager.clearCache()` |

#### Extended: upstream-compatible domain verbs

| Tool | Description | Arguments | Hints | Upstream counterpart |
| --- | --- | --- | --- | --- |
| `vb_list_libraries` | Libraries visible in the running session. | — | RO, I, OW | `list_libraries` |
| `vb_list_cells` | Cells and views of one library. | `lib` | RO, I, OW | `list_cells` |
| `vb_check_schematic` | `schCheck` + `dbSave` with scoped CIW diagnostics. | `lib`, `cell`, `view?` | D=false, I, OW | `check_schematic` |
| `vb_screenshot` | Capture a Virtuoso window; returns an image block and a saved path. | `window?`, `path?` | D=false, I=false, OW | `screenshot` |
| `vb_simulate` | Run one `.scs` netlist and return stats + chart path. | `netlist`, `mode?`, `timeout_sec?` | D=false, I=false, OW | `simulate` |
| `vb_read_waveform` | PSF statistics and optional samples at nearest time points. | `path`, `signals?[]`, `at?[]` | RO, I | `read_waveform` |
| `vb_search_docs` | Search installed Cadence documentation. | `query`, `limit?` | RO, I, OW | `search_docs` |
| `vb_lookup_skill` | Find SKILL functions by name fragment. | `query` | RO, I | `lookup_skill` |
| `vb_describe_skill` | Documentation for one SKILL function. | `func` | RO, I | `describe_skill` |
| `vb_load_file` | Load a local `.il` file into Virtuoso. | `path`, `timeout_sec?` | D, I=false, OW | `load_file` |
| `vb_ciw` | Recent CIW transcript lines for diagnostics. | `runtime?`, `lines?` | RO, I, OW | — (plugin-only) |

That is **26 core + 11 extended = 37 tools**; a `readonly` deployment exposes 11.
Section 5.4 records what changed from the DSH tools; sections 5.5-5.10 cover omissions,
output, resources, prompts, skills and protocol details.

### 5.4 How these tools differ from the DSH plugin tools

The plugin currently exposes four tools with action enums: `virtuoso_bridge_runtime`
(18 actions), `virtuoso_bridge_api` (2), `virtuoso_bridge_script` (4) and
`virtuoso_bridge_setup` (9) — 33 actions in four schemas. MCP splits that into one tool per
operation, because MCP clients discover, annotate and validate tools individually: an
action enum hides 18 operations behind one name, cannot carry per-operation annotations,
and makes every call pay for the union of all arguments.

Underneath, each MCP tool calls the same manager method as its DSH counterpart. The table
records the surface change and the reason, so an agent moving between the two does not
assume identical behavior. None of the upstream verbs is a DSH tool today (section 6.7);
"nearest DSH surface" below is the generic call an agent has to construct. Three classes
appear:

* **Split, same behavior** — the action name becomes the tool name; arguments are narrowed
  and typed; annotations are per operation.
* **Changed behavior** — the shared runtime forces new rules: `vb_stop` refuses while other
  agents are active, admin operations require the `admin` scope instead of a DSH permission
  card, and some DSH action pairs are merged.
* **New verb, no DSH equivalent** — the upstream-parity domain verbs and `vb_ciw`.

| MCP tool | Nearest DSH surface | Difference and why |
| --- | --- | --- |
| `vb_status` | `runtime action=status` | Action enum removed; `sections` narrows the payload so an external agent does not pay for the whole state. |
| `vb_connections` | `runtime action=connections` | Same data; connection editing is not an argument here. |
| `vb_instances` | `runtime action=instances` | Same; `connection` stays optional. |
| `vb_host_key` | `runtime action=host_key` | Same, read-only. |
| `vb_ping` | `runtime action=ping` | Same. |
| `vb_test_connection` | `runtime action=test_connection` | Same. |
| `vb_setup_status` | `setup action=status` + `preflight` | Two DSH actions folded into one tool with `preflight?`; saves a round trip. |
| `vb_setup_diagnose` | `setup action=diagnose` | Same. |
| `vb_script_status` | `script action=status` | DSH returns formatted text; MCP returns the structured job snapshot so another agent can branch on `state`, with the CIW block kept separately. |
| `vb_script_list` | `script action=list` | Adds `limit`/`cursor`; DSH returns a text list. |
| `vb_api_describe` | `api action=describe` | Same three zoom levels; the `action` field disappears because the tool is the action. |
| `vb_start` | `runtime action=start` | Same behavior; `subInstance` becomes `sub_instance` (MCP naming) and `connection` is optional. |
| `vb_stop` | `runtime action=stop` | New conflict check on other agents' active actions and `force` (admin). DSH stop never refuses, which is unsafe when one runtime is shared. |
| `vb_restart` | `runtime action=restart` | Same new conflict check. |
| `vb_select_instance` | `runtime action=select_instance` | Same. |
| `vb_deploy_daemon` | `runtime action=deploy_daemon` | Same. |
| `vb_evaluate` | `api action=call client.execute_skill` | New fixed verb: DSH needs the call action, target, method and a description to run one SKILL expression; this is one call and matches upstream's `evaluate`. |
| `vb_api_call` | `api action=call` | `action` removed; `target` defaults to `client`; still the generic escape hatch. |
| `vb_script_run` | `script action=run` | Same; `code`/`path` exclusivity is schema-enforced instead of a runtime error; `description` stays required. |
| `vb_script_cancel` | `script action=cancel` | Same. |
| `vb_trust_host` | `runtime action=trust_host` | Same fingerprint requirement; the `admin` scope replaces the DSH approval card. |
| `vb_save_connection` | `runtime action=save_connection` | `connectionConfig` becomes `config`; admin scope; secret stays write-only. |
| `vb_delete_connection` | `runtime action=delete_connection` | Same. |
| `vb_setup_install` | `setup action=install` / `update` | The two DSH actions are the same operation here, so MCP has one tool; `recreate`, `confirm` and `wait_ms` are unchanged. |
| `vb_setup_configure` | `setup action=configure` + `set_source` | Merged: `settings` and `source` are optional per call. |
| `vb_clear_cache` | `setup action=clear_cache` | Same. |
| `vb_list_libraries` | `api action=call client.library.list` | New fixed verb for upstream parity; DSH needs the generic call plus the method name. |
| `vb_list_cells` | `api action=call client.execute_skill` | New fixed verb; no typed cells method exists (`client.library.get` returns only name, path and technology), so the DSH route is a raw `ddGetObj` SKILL expression. |
| `vb_check_schematic` | `api action=call client.schematic.check_and_save` | New fixed verb; a typed schema prevents malformed schCheck calls. |
| `vb_screenshot` | `api action=call client.screenshot` | New fixed verb that returns an image block; the DSH `api` tool returns text/JSON only. |
| `vb_simulate` | none (script job or `spectre` call) | New fixed verb with a bounded timeout; DSH would need a script job or a raw API call. |
| `vb_read_waveform` | none (PSF parser via script) | New fixed verb returning stats plus an image; DSH has no waveform verb. |
| `vb_search_docs` | `api action=call client.search_docs` | New fixed verb; same underlying call. |
| `vb_lookup_skill` | `api action=call client.find_skill` | New fixed verb; saves the caller from guessing the target and method. |
| `vb_describe_skill` | `api action=call client.find_skill` | Same; upstream also resolves description through the same finder. |
| `vb_load_file` | `api action=call client.load_il` | New fixed verb; one path argument instead of a generic call or a SKILL `load(...)`. |
| `vb_ciw` | none | New: DSH only attaches CIW output to API/script results; an external agent needs an explicit read to diagnose a quiet failure. |

### 5.5 Deliberately omitted actions

The DSH tools expose more actions than the MCP surface. These are left out of v1 on
purpose:

| DSH capability | Why not a tool |
| --- | --- |
| `runtime action=list` | `vb_status` already lists runtimes. |
| `runtime action=detect_shell` | Configuration helper; belongs to the dashboard. |
| `runtime action=orphans`, `stop_orphan` | Rare, destructive, needs the dashboard's context. Document the CLI/dashboard path. |
| `setup action=preflight` | Folded into `vb_setup_status {preflight:true}`. |
| `setup action=set_source` / `configure` split | Merged into `vb_setup_configure`. |
| `setup action=caches` | `vb_setup_status` reports cache sizes; clearing is `vb_clear_cache`. |
| Per-op schematic verbs (`add_part`, `add_wire`, ...) | The plugin's Python schematic API is richer; `vb_api_call`/`vb_script_run` reach it. Adding five thin verbs would drift from upstream. |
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
  inspect `vb_status` and the request metadata first".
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
| `virtuoso://runtime/{runtime}` (template) | One runtime snapshot | |
| `skill://{skill}/{path}` (template) | Installed SKILL.md and references | same scheme as upstream |
| `docs://agent-workflows` | `references/agent-workflows.md` | Maestro/dialog recipes |
| `docs://plugin-guide` | Plugin guide | offline help |

Reads are confined to the resolved `instructionsDir` (prefix check, no `..`),
2 MB per file, and never expose credentials.

### 5.8 Prompts

| Prompt | Arguments | What it encodes |
| --- | --- | --- |
| `schematic-bringup` | `lib`, `cell` | status -> start -> check -> screenshot -> fix PDK callbacks -> re-check |
| `spectre-run` | `netlist`, `mode?` | start -> simulate -> read waveform; lean save guidance |
| `maestro-long-run` | `session` | run through the bridge Maestro API, poll with a script job, read only on confirmed completion — no MCP-side runner |
| `connection-bringup` | `connection` | host key -> human trust -> start -> status; includes the CIW load-line step |

Prompt text is static and versioned with the server; it never interpolates untrusted
content beyond the declared arguments.

### 5.9 Skills extension

Same shape as upstream: `skills/list` returns
`{uri, frontmatter, resources:[{uri, digest, size}]}` for each directory under
`instructionsDir/skills`, and `skills/get` returns one entry. Resources use
`skill://<name>/<relative path>`. This keeps an agent's existing Virtuoso skill
instructions working when it moves from upstream's server to this one.

### 5.10 Protocol behavior details

* `tools/list` is paginated and filtered by profile; definitions are sorted by name.
* Unknown tools and arguments are rejected with the same argument-validation error shape as
  the DSH tools; handlers never see unvalidated input.
* Renames use an alias table (upstream's pattern at `mcp_server.py:1503`), so a
  transcript from an older tool name keeps working.
* `notifications/initialized`, `notifications/cancelled` and `ping` behave
  as specified; notifications never get a response.
* Unknown protocol versions get JSON-RPC `-32022` with the supported list, matching
  upstream.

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
| Setup install | `startup` shells out to `virtuoso-bridge start` | `vb_setup_install` + `vb_setup_status`/`diagnose` |
| Connection profiles | None (environment only) | Full CRUD, host/jump/role fields, write-only secrets |
| Host-key trust | Not exposed | `vb_host_key` + explicit `vb_trust_host` |
| Instance selection | Not exposed | `vb_instances` + `vb_select_instance` (auto sessions) |
| Daemon deploy | Only via `startup` | `vb_deploy_daemon` with the CIW load line |
| Generic SKILL | `evaluate` | `vb_evaluate` (same semantics) |
| Generic Python | None | `vb_api_call` + `vb_script_run` (batched, venv, workers) |
| API introspection | None (fixed tools) | `vb_api_describe` (three zoom levels) |
| Curated domain verbs | 26 tools | 11 in `extended`; the rest reachable generically |
| Script jobs | None | `vb_script_run/status/list/cancel` |
| CIW diagnostics | Returned inside tool payloads | Attached to every call + `vb_ciw` |
| Resources | `virtuoso://status`, `skill://...` | same plus state/connections/runtime/docs |
| Prompts | 3 | 4 (3 workflows + connection bring-up) |
| Skills extension | Yes | Yes, same extension and URI scheme |
| Auth | None (process privilege) | Bearer token, loopback, readOnly/standard/admin scopes |
| Multi-agent attribution | None | Dashboard activity per MCP client |
| Rate limits | Per-tool in-process | Per-token, same shape |
| Protocol versions | 2026-07-28, 2025-11-25, 2024-11-05 | same |
| DSH dependency | None | DSH must be running |

### 6.2 Tool-by-tool mapping

| Upstream tool | Plugin MCP equivalent | Decision |
| --- | --- | --- |
| `status` | `vb_status` (+ `vb_ping`, `vb_setup_status`) | Superset; plugin adds setup/instance/dialog/agent state |
| `startup` | `vb_setup_install` -> `vb_deploy_daemon` -> `vb_start` | Split by concern; still requires the human CIW load line |
| `evaluate` | `vb_evaluate` | Exact parity (name, 64k cap, timeout bounds) |
| `search_docs` | `vb_search_docs` (extended) | Parity; also reachable via `vb_api_call` |
| `list_libraries` | `vb_list_libraries` (extended) | Parity |
| `list_cells` | `vb_list_cells` (extended) | Parity |
| `check_schematic` | `vb_check_schematic` (extended) | Parity (schCheck + dbSave + diagnostics) |
| `screenshot` | `vb_screenshot` (extended) | Parity; image block + path |
| `simulate` | `vb_simulate` (extended) | Parity for one netlist |
| `simulate_many` | — (use `vb_script_run` with a parallel loop) | No new batch runner in the plugin |
| `read_waveform` | `vb_read_waveform` (extended) | Parity for local/workspace PSF |
| `lookup_skill` | `vb_lookup_skill` (extended) | Parity |
| `describe_skill` | `vb_describe_skill` (extended) | Parity |
| `load_file` | `vb_load_file` (extended) | Parity |
| `new_schematic` | `vb_api_call client.schematic.create` | Generic; no thin verb |
| `add_part` | `vb_api_call client.schematic.*` | Generic |
| `add_pin` | `vb_api_call client.schematic.*` | Generic |
| `add_wire` | `vb_api_call client.schematic.*` | Generic |
| `build_schematic` | `vb_api_call client.schematic.*` or `vb_script_run` | Generic; the Python API is richer |
| `run_test` | `vb_api_call` Maestro API + existing Maestro jobs | No MCP-side job runner by design |
| `test_results` | `vb_api_call` Maestro reader | Same reason |
| `check_netlist` | `vb_script_run` over the netlist skill script | It is a skill script, not a bridge API |
| `capture_session` | `vb_api_call client.snapshot` (v2 may add a verb) | Generic in v1 |
| `list_pdk` | — | Server-local FS semantics; undecided |
| `search_pdk` | — | Same |
| `describe_pdk` | — | Same |
| — | `vb_connections`, `vb_host_key`, `vb_trust_host`, `vb_instances`, `vb_select_instance`, `vb_deploy_daemon`, `vb_save_connection`, `vb_delete_connection`, `vb_setup_*`, `vb_clear_cache`, `vb_script_*`, `vb_api_describe`, `vb_api_call`, `vb_ciw` | Plugin-only; no upstream equivalent |

### 6.3 Where the two surfaces genuinely differ

1. **Ownership.** Upstream's tools assume "this process is the bridge". The plugin's tools
   assume "this profile has one bridge, and you are one of several callers". That is why
   `vb_stop` needs a conflict/force model, `vb_status` reports attached agents, and
   `vb_start` can return `waiting`/`needs-trust` rather than a ready session.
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

### 6.4 What to adopt from upstream

* Protocol versions, `initialize`/`server/discover` negotiation and the
  `-32022` error.
* `resultType` + `_meta.serverInfo` + TTL/cache-scope conventions where they do
  not confuse plain clients.
* Accurate MCP annotations on every tool.
* Alias table for renamed tools (hidden from `tools/list`).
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
  server key (`vb-dsh`).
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

**No static exposure.** DSH registers exactly four tools (`virtuoso_bridge_runtime`,
`virtuoso_bridge_api`, `virtuoso_bridge_script`, `virtuoso_bridge_setup`). `index.js` and
`lib/*.js` contain no MCP code; upstream's `mcp_server.py` is shipped in the npm `files`
list but is never registered or launched. The plugin prompt section lists the four tools,
the API targets and the skill directory, never the 26 upstream verb names. The installed
instructions copy contains `skills/`, `references/agent-workflows.md`, `README.md` and
`AGENTS.md`; it does not contain `mcp/README.md`, and nothing in it names the upstream
tools.

**Reachability is indirect.** Of the 26 upstream verbs:

* 14 are reachable through `virtuoso_bridge_api action=call` (for example `evaluate` →
  `client.execute_skill`, `list_libraries` → `client.library.list`, `check_schematic` →
  `client.schematic.check_and_save`, `run_test` → `client.maestro.run_and_wait`, `load_file`
  → `client.load_il`). Two of these are split rather than one call: `status` is `vb_status`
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
* 3 are not exposed: `list_pdk`, `search_pdk` and `describe_pdk`, whose local-filesystem
  scan exists only in `mcp_server.py`.

**Awareness is discoverable, not named.** The API tool's description tells the agent it can
`describe` any target; the skill references name many of the methods above
(`client.library.list`, `client.search_docs`, `client.find_skill`,
`client.maestro.run_and_wait`, `check_and_save`, `run_simulation`/`run_parallel`,
`read_psf_ascii`, `client.load_il`, `execute_skill`), and `references/agent-workflows.md`
names the Maestro and dialog calls. But no DSH context names the upstream tools, and an
agent that never calls `describe` or loads the skill sees only four generic tools.

**Consequence for this plan.** The 11 extended verbs are additive, not duplicates: they give
other agents a named, typed surface for capabilities DSH reaches only generically. They also
mean the two surfaces will diverge in discoverability unless the skill or prompt names the
new operations.

---

## 7. Implementation plan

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

* 26 core tools with redaction and error mapping; agent attribution
  (`mcp:<client>/<session>`); CIW block formatting reused from `lib/ciw-output.js`;
  results-cache paths reused.
* Conflict model for `vb_stop` (active agents) and `force`.
* Acceptance: stub-manager tests per tool, one live smoke (status -> start -> evaluate
  `1+1` -> script -> stop), dashboard shows the MCP client.

### Phase 3 — resources, prompts, skills (1 session)

Files: `lib/mcp/resources.js`, `lib/mcp/prompts.js`, tests.

* Confined resource reads, templates, skills extension, four prompts.
* Acceptance: traversal tests, size caps, prompt rendering.

### Phase 4 — extended domain verbs (2–3 sessions)

Files: `lib/mcp/domain.js`, tests + live smoke.

* Verify each mapping against `vb_api_describe` on a live runtime before shipping.
* `vb_simulate`/`vb_read_waveform` with image blocks and structured stats;
  `vb_screenshot` writes to the results cache.
* Acceptance: list/check/screenshot smoke; others stub-tested; no invented method names.

### Phase 5 — docs, site, packaging (1 session)

* `docs/mcp-server.md` (user guide), a section in `docs/plugin-guide.md`, README
  tool table, `site/` page(s) (English + zh-CN if the site is shipped),
  `cordis.patch.yml` defaults (`mcp.enabled: false`, `mcp.profile: core`,
  `mcp.scope: readOnly`), `package.json` `files`, `scripts/mcp-smoke.mjs`.
* Acceptance: `node --check` list, full `node --test tests/*.test.mjs`,
  `check-site`/`check-site-terms`, `check-no-private-data`,
  `npm pack --dry-run`.

### File map

| File | Purpose |
| --- | --- |
| `lib/mcp/protocol.js` | JSON-RPC framing, versions, errors |
| `lib/mcp/registry.js` | tool definitions, profiles, aliases, scope filter |
| `lib/mcp/validate.js` | compact schema validator (no dependency) |
| `lib/mcp/server.js` | HTTP route, sessions, SSE, batch |
| `lib/mcp/auth.js` | token issue/rotate/verify, rate limits |
| `lib/mcp/handlers.js` | tool -> manager/setup mappings |
| `lib/mcp/domain.js` | extended parity verbs |
| `lib/mcp/resources.js` | resources + templates + skills |
| `lib/mcp/prompts.js` | four prompts |
| `lib/mcp/redact.js` | secret/state redaction |
| `scripts/mcp-smoke.mjs` | live smoke (opt-in) |

---

## 8. Test plan

| Layer | Tests |
| --- | --- |
| Protocol | framing, batch, notifications, unknown method, invalid params, version negotiation, `-32022`, 202 responses |
| Registry | unique names, schema validity, hints/scope consistency, profile filtering, alias resolution, pagination |
| HTTP | auth missing/bad/rotated, loopback-only, cross-origin rejection, body cap, session TTL, SSE framing |
| Tools | one test per core tool with a stub manager; error mapping; redaction; conflict on `vb_stop`; `force` |
| Domain | mapping table snapshot; argument parity with upstream where names match |
| Security | scope matrix, secret never in output, resource traversal, token not in logs/state |
| Contract | validate `tools/list` against `virtuoso-bridge-lite/tests/fixtures/mcp/2026-07-28.schema.json`; compare shared tool arguments with upstream definitions |
| Live (opt-in) | status -> start -> evaluate `1+1` -> library list -> script -> stop; skipped without `VB_MCP_LIVE=1` |

The existing suite stays authoritative: `node --test tests/*.test.mjs` plus the checks
in `docs/plugin-guide.md:511`. MCP tests must not need Python or a live server by
default.

---

## 9. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| An MCP agent stops or restarts the runtime under a DSH agent | `vb_stop` conflict on active actions; `force` is admin; annotations; dashboard activity |
| Token copied into a shared dotfile or logs | copy-once token, rotate button, never log; treat the copied client config as a credential |
| Long tools outlive client timeouts | return job ids/pending for install and scripts; progress notifications when the client accepts SSE; never auto-retry |
| DSH not running when an MCP client connects | loopback connection refused; the copied config is inert until DSH starts, and the guide documents the error |
| Two MCP servers (upstream + plugin) fight over port/daemon | `vb_` prefix, coexistence guidance, no auto-config of both |
| Schema drift between DSH tools and MCP handlers | handlers call the same manager methods; per-tool tests; optional later extraction of shared action functions |
| Windows loopback/permission quirks | test `::1`/`::ffff:127.x`, treat file modes as best-effort, never rely on them for auth |
| Protocol churn | version adapter isolated in `protocol.js`; pin supported versions |
| Arbitrary-code scope surprise | one-sentence warning next to the scope selector; default `readOnly` |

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
4. Is SSE needed in v1 beyond progress? If not, ship POST-only and add GET later.
5. `vb_read_waveform` local-path semantics: accept only workspace/local paths, or add a
   transfer step for remote PSF files? Start local-only, document it.
6. Compat mode (upstream server pointed at the plugin tunnel): does upstream honor the
   plugin's exported env for token and restart? Spike before documenting.
7. Should `vb_api_call` have a deny-list for obviously destructive methods under
   `standard`? A deny-list is false security; scopes and docs are the boundary for now.

---

## 11. Acceptance checklist

- [ ] A local MCP client can list tools over HTTP without DSH-specific knowledge.
- [ ] A Streamable HTTP MCP client can complete status -> start -> evaluate -> stop.
- [ ] All MCP calls appear in the dashboard with client attribution.
- [ ] At matching scope, `readonly` lists 11 tools, `core` 26, `extended` 37; no tool
      can exceed its scope.
- [ ] `vb_stop` refuses while another agent is active unless `force`.
- [ ] Every response with an unknown outcome carries request metadata and a "do not retry"
      instruction.
- [ ] No secret appears in any response, resource, log or state snapshot.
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

* `lib/tools.js` — the four DSH tools and their 33 actions (schemas at 413, 605, 689, 757);
  prompt section at 870.
* `lib/manager.js` — public manager surface (`callApi` 2610, `describeApi` 2652,
  `runScript`/`getScript`/`listScripts`/`cancelScript`, connection/instance/deploy methods).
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
live `vb_api_describe` verification before implementation (section 7, Phase 4).
