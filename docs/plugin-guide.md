# Virtuoso Bridge — DSH plugin guide

**English** | [简体中文](plugin-guide.zh-CN.md) · [README](../README.md)

This guide covers installation, the DSH surfaces, runtime behavior, agent tools,
troubleshooting, and development for the `dsh-virtuoso-bridge` plugin.

A browsable version of this material, with dedicated agent-tool and workflow
chapters, is published at <https://nekomona.github.io/dsh-virtuoso-bridge/> in
English and 简体中文.

## 1. What the plugin is

The plugin wraps [virtuoso-bridge-lite](https://github.com/Arcadia-1/virtuoso-bridge-lite)
for DeepSeek Harness (DSH). It manages:

- an isolated Python virtual environment containing virtuoso-bridge-lite;
- SSH connections and host-key trust;
- persistent SSH tunnels and CIW-side daemons across conversations;
- fixed-port legacy daemons and automatic-session/instance discovery;
- batched Python jobs and direct access to the whole Python API;
- a durable task watcher that samples on its own timer and wakes the submitting
  session with a brief when a criterion is met;
- a left configuration page and a right runtime panel.

It is a DSH bundle with a Host half (`index.js`, `lib/`) and a Client half
(`client.js`). A per-runtime Python sidecar (`runtime/vb_sidecar.py`) holds the
actual virtuoso-bridge client. For fixed-port remote connections the Host also
owns the SSH forward: `lib/tunnel.js` spawns `ssh -N -L` as a hidden,
non-detached child, waits for OpenSSH's `Entering interactive session` log line,
and reports tunnel state from child-process events instead of probing the
forward port. `runtime/vb_plugin_env.py` installs an adoption shim so every
Python helper uses that forward (PID + local/remote port) and never starts a
second `ssh.exe`. Non-detached is required on Windows: a hidden non-detached
child keeps a hidden console which the implicit `ProxyJump` child inherits,
whereas a detached tunnel makes that grandchild open a visible console window.
Automatic-session connections run the read-only instance discovery before the
tunnel is opened, so the Host forwards to the instance the sidecar will select.
The plugin does not
implement its own Maestro runner, job store, dialog manager or history manager;
those are the upstream VBL/DSH facilities. Its one scheduler is the task
watcher, which dispatches no simulation and only samples.

## 2. Requirements

- DeepSeek Harness 0.2.2-class release with Cordis 4.x.
- Node.js for the Host half (provided by DSH).
- Python 3.9+ for the plugin venv. Install and update check the local
  interpreter before creating or repairing the venv; an unsupported version
  stops the install with an actionable error and creates no venv.
- Network access to a Python package index for the first install.
- Optional but recommended: OpenSSH (`ssh`) on `PATH`. Without it, installation
  requires explicit confirmation and uses the bundled Paramiko backend.
- Reachable SSH host and a running Virtuoso CIW for actual SKILL work.

## 3. Install

The bundle is published as the public scoped package
**`@nekomona/dsh-virtuoso-bridge`**.

### From npm (recommended)

Ask the agent to install that bundle, or run the plugin manager’s
`install_bundle` with the package name:

> Install the DSH bundle `@nekomona/dsh-virtuoso-bridge`.

No submodule and no Python checkout is required. The tarball contains the
packaged subset of `virtuoso-bridge-lite/` that the plugin installs
(`pyproject.toml`, `README.md`, `AGENTS.md`, `LICENSE`, `mcp_server.py`,
`src/**`, `skills/**`) plus `virtuoso-bridge-lite.pin.json`, so the plugin only
creates its venv and pip-installs that source.

### From a git checkout (development)

```powershell
git clone --recurse-submodules https://github.com/nekomona/dsh-virtuoso-bridge.git <plugin-directory>
```

`virtuoso-bridge-lite/` is a git submodule pinned to upstream
virtuoso-bridge-lite. If the clone was made without `--recurse-submodules`,
initialise it before installing:

```powershell
git submodule update --init virtuoso-bridge-lite
```

Install the local bundle through DSH, or ask the agent:

> Install the plugin bundle at `<plugin-directory>`.

Reload the DSH page once after installation so the browser bundle is current.

Data lives under:

```text
%USERPROFILE%\.dsh\virtuoso-bridge\<profile>\
```

`<profile>` defaults to `default`; override with `$DSH_PROFILE`,
`config.dataDir`, or `VB_PLUGIN_DATA_DIR`.

## 4. First-run configuration

Open **Virtuoso Bridge 配置** from the left global panel list. The page opens on
**Server connections**. Environment, defaults, storage, and activity are folded
until needed.

### 4.1 Environment

The environment card provides:

- **Install** when the venv is missing;
- **Diagnose** when installed;
- a `⋯` menu with **Repair** and **Update**;
- a collapsed **Source and install log** area containing:
  - source mode (bundled source / local repo / git);
  - Python executable;
  - local repo path or git URL/ref as appropriate;
  - the `virtuoso-bridge-lite.pin.json` pin (upstream commit, date, license) for
    the bundled source;
  - install log;
  - backend and documentation details.

Source selection and `pythonPath` are saved together. Install and update first
persist the visible source draft, so the chosen source is actually used.

### 4.2 Source modes

- **Bundled source** — default; installs the pinned `virtuoso-bridge-lite/` git
  submodule (`1f186abfbb3d658211743cd707f3156ed2f59a87`, recorded in
  `virtuoso-bridge-lite.pin.json`). The pin is an exact commit hash and
  `.gitmodules` declares no `branch`, so upstream `main` moving cannot change the
  bundled source; do not run `git submodule update --remote`. No
  tool-repository network access; pip still needs its normal package index. A
  source install must have the submodule checked out: when
  `virtuoso-bridge-lite/` is missing or uninitialised the install fails with an
  actionable error naming
  `git submodule update --init virtuoso-bridge-lite` (and the pinned commit). npm
  users never hit that state, because the published tarball carries the packaged
  subset of `virtuoso-bridge-lite/`.
- **Local development repo** — editable install from
  `source.localRepoPath`. Code changes apply on the next runtime start.
- **Git repository** — clone from `source.repoUrl` at `source.gitRef` into the
  profile data directory.

### 4.3 Connections

Each connection card shows:

- state and name;
- **Start/Stop**;
- **Edit**;
- **Test**;
- **Deploy daemon setup**;
- **Choose instance** for automatic sessions (read-only discovery scoped to the
  configured workdir, with **Scan all workdirs**);
- `⋯` for DSH auto-connect and delete.

Cards are grouped by SSH endpoint (`user@host:port`, including a jump host when
present). Each group header counts the connections and active runtimes and offers
**Detect sessions** and **New connection on this server**.

The connection editor keeps primary fields visible and folds advanced network
settings, host roles, shell/Cadence environment, credentials, and workdir
sub-instances. Editing scrolls the editor into view. With automatic sessions the
editor can also run read-only discovery before the row is saved: fill in the
server, press **Discover instances**, and pick a row to copy its workdir and
instance port into the draft.

**Detect sessions** lists every daemon registered on that server and marks the
rows already owned by a connection or workdir sub-instance (workdir first, then
port). Rows no connection owns offer **Add as connection**, which opens the
editor prefilled with the server, workdir and port. The editor's pre-save
discovery works the same way, so a new server can be filled in, scanned, and
matched to an existing CIW without typing a port.

Advanced connection fields include jump host, SSH backend (Paramiko by default), SSH proxy, identity
file, role overrides (`daemonHost`, `deployHost`, `guiHost`, `spectreHost`),
remote scratch root, client id, notes, and sub-instances. Prefer an absolute
remote scratch root: Virtuoso `load()` does not expand `~`, so a `~`-prefixed IL
path would fail, while `~/` is still accepted and resolved on the remote account
before any deployment or upload.

**Test** is a layered health report, not just an SSH ping. It shows SSH reachability
and authentication, the remote Python interpreter, whether the configured scratch
root exists/is private/writable, and what answers the configured daemon port
(`ready`, `no-listener`, `legacy`, `auth`, `timeout`). The daemon probe also runs
when the runtime is stopped, and the card marks the target ready only when both
SSH and a signed daemon pass. When that runtime is running, Test reuses its
Host-owned tunnel (the helper adopts the same PID/ports) instead of opening a
second `ssh.exe`; a stopped runtime gets a short-lived Host-owned probe tunnel,
so Test no longer launches the old free-running upstream forward. A fixed
deployment result says whether it reused an
existing daemon; a missing root under the home is created (with a `_`/`-` typo
warning), while a missing root elsewhere gets a specific `mkdir` hint.

Creating a connection — or changing an existing row's SSH target — is a
modification outside the workspace. The profile is a standing grant: starting it
opens an SSH session and a signed bridge daemon on that account, where the agent
can run shell commands, Python and SKILL. The agent tool therefore asks for
approval through DSH's permission card unless the session has **Full access**
(`danger-full-access`); a rejected or unavailable approval is final. Saves that
repeat the same SSH target (notes, scratch roots, sub-instances, environment)
and the page's own **Save** button need no approval.

### 4.4 Credentials

Daemon tokens are stored through the DSH credentials service, not in the
connection JSON or logs. The token field is write-only; the UI shows whether a
token is stored and can clear it.

## 5. Daemon deployment

**Deploy daemon setup** prepares/uploads the generated account bootstrap. It
does not start a tunnel, start/connect a daemon, or load SKILL. After it
succeeds, copy/load the returned line in the intended idle CIW:

```skill
load("/path/to/virtuoso_setup.il")
```

### Fixed-port mode

The connection selects a remote port (or derives one from the SSH user). The
CIW-side setup starts the daemon on that endpoint. Starting such a connection
first probes that port and attaches to a signed, already-running daemon without
deploying; deployment is the fallback when nothing answers. The result carries
`recommendedAutoSessions` because a fixed legacy deployment is not discoverable
after a CIW restart.

### Automatic sessions

Set `autoSessions` or use workdir sub-instances. Discovery lists every registered
daemon, then the plugin narrows the candidates by the connection's
`remoteWorkDir` using the same POSIX normalization as upstream
`VB_REMOTE_WORK_DIR`; two CIWs on one server therefore resolve to their own
workdir without a manual selector. The filter is passed to the bridge and applied
again before the tunnel opens, so the Host forwards to the instance the sidecar
will select.

Discovery probes the remote interpreter with a real `python -c` payload, prefers
the Cadence-bundled Python and then `/usr/bin/python3`, and skips shell wrappers
such as Calibre's `python3` that fail on parentheses. Without a workdir filter,
more than one remaining instance is ambiguous: Start keeps the runtime stopped and
opens the instance chooser instead of guessing.
Choosing a row stores its port and workdir on the connection and restarts an
existing runtime. **Scan all workdirs** lists the rest of the server, and detected
rows without a connection can be added in one click. Each sub-instance has its
own VBL profile/sidecar and appears as a separate runtime card.

### Conflict handling

If the remote generated bundle differs from the current bundle, normal
deployment does **not** overwrite it. The panel reports:

- the new/current package version when available;
- the existing daemon version when available, otherwise `version unknown`;
- the backend conflict details.

Only an explicit red **Overwrite** button authorizes replacement. The old
bundle is retained as a backup. Shared setups configured through
`daemonSetup` / install-daemon are read-only to clients.

After an overwrite, load the newly returned setup line in the CIW.

## 6. Runtime lifecycle

Runtime states:

| State | Meaning |
| --- | --- |
| `stopped` | no managed runtime |
| `starting` | tunnel/sidecar starting |
| `connecting` | sidecar connecting/deploying |
| `waiting` | tunnel up, daemon not answering |
| `running` | daemon responding |
| `error` | start/health/runtime failure |
| `needs-trust` | unknown SSH host key awaiting user confirmation |

The runtime panel shows connection state, daemon/health summary, remote project
working directory, and error details. The Host health loop checks status every
20 seconds and inspects X11 dialogs when the daemon is not answering.

### Popup/blocked CIW

When a modal dialog blocks the daemon:

- status includes the dialog title;
- the panel shows a warning;
- the hint tells the user to click/answer the dialog in Virtuoso, then refresh;
- it does **not** ask the user to reinstall or redeploy the daemon.

For a daemon that was previously healthy but stops answering, the panel shows a
daemon-lost reason instead of the initial setup hint.

## 7. Right runtime panel

The right tab is fixed to **Virtuoso Bridge**. In a narrow tab, DSH handles
label clipping/hiding.

Contents:

- **Environment**: shown only when the environment is not ready; provides an
  **Open settings** prompt.
- **Server connections**: all connections with Start/Stop, status, and a details
  disclosure.
- **Task queue**: the watch tasks of every connection, grouped per connection.
  Each row shows kind, state pill, next sample as a relative time, consecutive
  progress (for example 2 of 3), the last sample, the brief state, and the
  actions **Cancel** (or **Clean** once the task is terminal) and
  **Show brief**.
- **Agent activity**: current session's agent pinned at top and highlighted.
  Each agent expands/collapses its own history. Running tools stay visible.
  External sessions have an **MCP** badge, token name (if set) and client name.
  Expand a row for its eight most recent completed tool calls, outcomes and
  durations. A hybrid call shows its actual operation, not the `vbridge_call`
  wrapper. Discovery via `vbridge_describe` counts; protocol negotiation,
  tool listing and requests rejected before dispatch do not. MCP history
  records no arguments or results. After disconnect the row becomes inactive
  when the session closes or expires. Clients without a session are grouped
  by issued token. History is bounded and in memory; restarting the host
  clears it. The token card's **Activities** list still shows open sessions.
- **Connection pills**: on the same line as **Last used**, each server the agent
  has connected to appears as a pill. An inactive server >10 minutes is gray;
  >30 minutes is omitted from the pills only. The agent row remains.
- **Storage**: one-line size/free-space summary. The full path/size/clear list is
  on the configuration page.

Double-click an agent row to open that DSH session in the main view. Single
click toggles its history.

### Composer button

The composer button uses the project VB mark and a status dot:

- green: connected;
- yellow: waiting/blocked;
- red: error;
- breathing green: an operation for that session is running.

There is no extra text. The button is absent when the session has no active
runtime.

## 8. Agent tools

### `virtuoso_bridge_runtime`

Actions include:

- `status`, `list`
- `start`, `stop`, `restart`
- `ping`
- `deploy_daemon`
- `instances`, `select_instance`
- `detect_shell`
- `host_key`, `trust_host`
- `save_connection`, `delete_connection`, `connections`

Examples:

```text
virtuoso_bridge_runtime action=status
virtuoso_bridge_runtime action=start connection=lab
virtuoso_bridge_runtime action=deploy_daemon connection=lab
virtuoso_bridge_runtime action=select_instance connection=lab port=65123
```

`status` includes only active/recent agents; it reports project cwd, daemon
state, dialog state, setup hint (only before first readiness), and errors.
`save_connection` creates the row when neither its `id` nor its `name` matches an
existing connection, and an existing row is retargeted when `host`, `user`,
`sshPort`, `jumpHost`/`jumpUser` or a role host changes. Both cases ask the user
for approval through DSH's permission card unless the session has **Full
access**; a rejected or unavailable approval is final.

### `virtuoso_bridge_api`

Describes and calls any public VBL target:

```text
virtuoso_bridge_api action=describe
virtuoso_bridge_api action=describe target=client
virtuoso_bridge_api action=describe target=client.schematic
virtuoso_bridge_api action=describe target=client.schematic method=open_window
virtuoso_bridge_api action=describe method=open_window
virtuoso_bridge_api action=call target=client.schematic method=open_window ...
```

`describe` without a target returns a compact index on purpose: one line per
target with its class name and method/property counts, one line per documented
class, and a hint to describe a target. Add `target=` to get that target's
methods one line each as `name(signature) -> return` with a short summary, plus
its properties and child targets; add `method=` for exactly one method with its
full docstring and parameter table. `method=` alone lists which targets define
that method.

If an answer still exceeds the inline budget (about 14,000 characters), it is
not cut off: the full payload is written as JSON under `<cache dir>/results/`
and the reply ends with that path so it can be read or grepped. This also
applies to large `action=call` results; clear them with
`virtuoso_bridge_setup action=clear_cache cache=results`.

Targets include `client`, `client.schematic`, `client.layout`, `client.library`,
`client.symbol`, `client.maestro`, `client.sos`, `client.dialogs`,
`client.requests`, and `spectre`.

A `call` may carry an optional one-line `description`. Calls render in the Chat
as the same expandable code card as a script run: an `execute_skill` call shows
its SKILL source, another call shows its arguments, and the card uses the
Virtuoso Bridge badge.

### `virtuoso_bridge_script`

The Python environment supplies dependencies. The DSH session policy determines which files a local script can access and whether the plugin supplies a bridge client.

| Session policy | Local Python | Bridge scripts and simulation checkers |
| --- | --- | --- |
| Read-only | Fresh DSH sandbox | Unavailable |
| Workspace-write | Fresh DSH sandbox | Explicit approval for each script or recurring watch |
| Full access | Managed bridge job | Available without an extra prompt |

**Local runs.** Omit `connection` and `runtime` and leave `connect` unset or false. Supply inline `code` or a file `path`. The worker reads files inside the sandbox and returns printed output and `result`. It does not inject a client or PDK helpers. For a `DSH job` ID, use `job_output` or `job_kill` in the owning session, not the bridge job controls. Without a job registry or owner the same confined run waits synchronously. A missing sandbox never triggers an unconfined retry.

**Access requests.** In workspace-write, provide inline `code`, one explicit `connection` (or `runtime` for scripts), `sandbox_permissions: "danger-full-access"` and a nonempty `justification`. Approval grants unrestricted local Python, not just network access. A single script uses a fresh process. A simulation watch runs its checker immediately and may repeat after restart until it finishes, fails or is cancelled. Rejection is final for that request. Resource-only watches do not need Python approval.

**Diagnostics.** The result reports the selected policy and backend enforcement level. Partial enforcement is not complete isolation. For an uncaught Python error, look for the script filename or `<inline>`, line number and source statement before the traceback. A runner failure before Python starts has no script line.

**Connected example** (managed bridge execution):

```python
result = {"windows": client.schematic.list_windows()}
```

Managed bridge job behavior:

- `run` creates an action/job and returns `Running` with a job id if not finished.
- `status` returns the full job snapshot.
- `list` lists recent jobs.
- `cancel` cancels a job.
- A required one-line `description` labels the call and the Chat tool card.
- `run` takes exactly one source, inline `code` or `path` to a Python file; the
  caller chooses and each job is independent. A file gives more reuse because
  the file tools can read, edit and rerun it; a relative `path` resolves against
  the Session working directory.
- The Chat tool card shows `Script: <description>`, code, and result and is
  always expandable. A bridge `execute_skill` call uses the same card, showing
  its SKILL source as code; both cards carry the Virtuoso Bridge badge.
- Scripts expose `list_pdk()`, `search_pdk(query, lib=None, limit=20)` and
  `describe_pdk(lib)` for server-local PDK discovery. Roots come from
  `VB_PDK_ROOTS` and `VB_CDS_LIB`; remote-only PDKs are absent. See the
  [PDK helper reference](pdk-python-api.md).

### `virtuoso_bridge_setup`

- `status`, `preflight`
- `install`, `update`
- `diagnose`
- `configure`, `set_source`
- `caches`, `clear_cache`

### `virtuoso_bridge_watch_*`

Eight tools manage **watch tasks**: long-horizon requests the plugin keeps
sampling on its own timer. The plugin dispatches no simulation and submits
nothing; it polls and produces exactly one brief per criterion.

| Tool | Purpose |
| --- | --- |
| `virtuoso_bridge_watch_submit` | Submit a resource or simulation watch |
| `virtuoso_bridge_watch_list` | Tasks of one connection with state, next sample and brief state |
| `virtuoso_bridge_watch_status` | One task with its recent samples and briefs |
| `virtuoso_bridge_watch_cancel` | Stop one task; its pending briefs become undelivered |
| `virtuoso_bridge_watch_briefs` | Claim the pending briefs (the pull fallback for a missed wake) |
| `virtuoso_bridge_watch_ack` | Ack a claimed brief with the lease id the claim returned |
| `virtuoso_bridge_watch_sweep` | Run the stale check and trim the ledger now |
| `virtuoso_bridge_watch_notify` | Show and run the admin-configured out-of-band notifier |

- `kind: "wait_for_resource"` samples one server metric through a read-only
  probe (`load1`, `load5`, `memFreeBytes`, `diskFreeBytes`, `diskFreeRatio`,
  `quotaState`) and fires when `{metric, path, op, value}` has held for
  `requiredConsecutive` samples (default 2).
- `kind: "wait_for_simulation"` takes a Python **checker** (inline `code` or a
  file `path`) run in the bridge venv. Its last stdout line must be one JSON
  object with `state` in `running | finished | failed | unknown` and a `summary`
  string. Submit test-runs the checker: a contract violation, a non-zero exit or
  a timeout is rejected with the output tail and stores nothing; an already
  terminal checker creates the task and its brief at once.
- After a successful submit the agent ends its turn. The plugin wakes the
  submitting session with the brief as an ordinary follow-up turn; a delegated
  target is refused and a subagent resolves to its tree root.
- A brief is history-free, carries no credentials and never authorizes
  cancelling anything on the server. Claiming leases a brief (5 minutes by
  default); an expired lease returns it to `pending` and counts one attempt; at
  three attempts it becomes `undelivered` and stays visible. Nothing is
  auto-cancelled because delivery failed.
- Task states: `watching`, `satisfied`, `delivered`, `undelivered`, `error`
  (three consecutive sample failures, last good sample kept), `stale`,
  `cancelled`. A stale task keeps its last sample, its reason and its pending
  briefs; reasons are `connection-missing`, `connection-disabled`,
  `runtime-gone`, `checker-missing` and `overdue`.
- The ledger is one JSON file per connection under `<dataDir>/tasks/`, written
  atomically, so tasks, briefs and delivery records survive a Host restart.
  Leases are process-bound and return to `pending` after a restart. The sweep
  trims sample rings and deliveries and removes terminal tasks past a 7-day
  retention; it never removes a pending brief.
- The out-of-band notifier is configured only through the admin-scoped MCP tool
  `vbridge_task_notify`, because configuring it starts a program on this machine. The
  DSH tool can show it and run it for the briefs still pending.
- The **Task watcher** card on the configuration page switches the whole
  feature off and on, live. Off closes the ledger, stops every sample timer and
  makes every watch tool answer that the watcher is switched off; on reopens the
  tasks that are still in the ledger.

The [agent workflow recipes](agent-workflows.md#waiting-for-a-long-run-submit-a-watch)
show a checker and the brief handshake.

### MCP server

The **MCP server** section of the settings page exposes the managed runtime as
a local Streamable HTTP MCP endpoint:

1. Open **Virtuoso Bridge** and find **MCP server**.
2. Press **Enable**, then choose the **default tool profile** (`readonly`,
   `core`, `extended`) and the **default authorization scope** (`readOnly`,
   `standard`, `admin`); a newly issued token inherits both.
3. Press **Issue token**; the new line shows its secret at once, and **Show**
   brings it back later (the settings file keeps only the hash, the DSH
   credentials service keeps the secret).
4. Paste the configuration into the MCP client. The endpoint is
   `http://127.0.0.1:32161/__dsh/virtuoso-bridge/mcp` by default with an
   `Authorization: Bearer <token>` header. Use the port on the MCP card,
   not the GUI port. Changing the port persists across reloads.
5. The **Issued tokens** list at the bottom of the card is a grid with one line
   per token under shared headers: name, toolset, access, the token with its
   middle replaced by dots, then **Copy**, **Copy JSON** and **Invalidate**.
   **Show** reveals the secret and turns into **Hide**; while a token is hidden,
   **Copy** and **Copy JSON** are off. A token whose secret was never stored
   cannot be shown: its **Show** is disabled and the line offers **New secret**,
   which re-issues a secret for that same token and closes the sessions the old
   one opened. Hovering the name reveals **Edit**, a double click on it does
   the same, and **Enter** finishes the edit. A token that opened a session
   carries an indented **Activities** line that folds out those sessions, each
   with a **Close** button. **Invalidate** drops that token, its stored secret
   and its sessions. A token nobody named is shown under the client name its
   first session reported, or the last four characters of its key. A tool is
   listed only when both the profile and the scope of the calling token allow
   it, and `vbridge_status` tells the client which tools are gated and what
   unlocks them.
6. Uncheck **Also offer the stock MCP tool names** to drop the ten verbs that
   exist only to mirror the upstream MCP server's tool list; `extended` then
   lists 36 tools instead of 46.

The default is `core` + `readOnly`; `standard` grants code execution in the
bridge venv and the CIW, and `admin` adds connection, trust, install, cache,
stale-sweep and notifier actions. The profiles expose 11, 35 and 46 tools.
Every tool is named `vbridge_*`, and a tool that acts on a runtime takes
`connection` or `runtime` so two live connections cannot be confused.
See [the MCP guide](mcp-server.md) for the full reference.

The same watch ledger is reachable over MCP as `vbridge_task_*`. A session sees one
way to read a brief, chosen at `initialize`: a client that speaks protocol
`2025-11-25` and declares `capabilities.tasks` submits with `task: {}` and reads
`tasks/result` (with a `GET` stream for `notifications/tasks/status`), and every
other client holds `vbridge_task_wait` or claims with `vbridge_task_briefs`. The tools of
the other methods are not listed, and the session list shows the mode each
client got.

### CIW diagnostics in tool results

A `virtuoso_bridge_api` `call` and a settled `virtuoso_bridge_script` job append a
compact CIW block to the result when the CIW printed something while the call
ran:

```text
--- CIW: 1 warning, 1 error, 1 output line (41 other lines) ---
*WARNING* (DB-270212): dbOpenCellViewByType: ...
CDF: An error occurred when evaluating callback.
```

Warnings are force-flushed out of the SKILL warning port and the block is read
from the session `CDS.log`; Virtuoso's transcript writer batches that text, so a
line can still arrive in the next call's block. A failed call and a settled
script job wait briefly before reading to improve same-call delivery. The block
is best effort and can be absent (a local Windows Virtuoso, a missing `/proc`,
or a busy lane). The CIW is shared: a line may come from the human
typing in Virtuoso or from another tool, so read the block as CIW output, never
as proof about the result it is attached to. Capture never fails a call;
uncheck **Report CIW warnings/errors with results** (`ciwReport`) on the
configuration page to turn it off.

The [agent workflow recipes](agent-workflows.md#ciw-diagnostics-after-a-call)
show how to read the CIW explicitly when the block is missing or too late.

## 9. Activity, storage, and diagnostics

- Global **Activity** is on the configuration page, folded by default.
- **Storage** is on the configuration page with cache labels, paths, byte sizes,
  file counts, free space, and per-item Clear controls.
- The right panel keeps only a storage summary.
- Runtime diagnostics include stage, SSH backend, host-key probe, tunnel/daemon
  state, error details, and dialog inspection.
- The task ledger is one JSON file per connection under `<dataDir>/tasks/`;
  watch diagnostics (stale reasons, sample errors, delivery attempts) appear in
  the panel and in the plugin log.

## 10. Security

- Host-key trust is explicit; changed keys are conflicts, never silently
  replaced.
- Creating a connection or changing its SSH target is an outside-workspace
  access grant; the agent tool asks for approval unless the session has Full
  access, and a rejection is final.
- Daemon tokens are held by DSH credentials and passed through the sidecar env.
- The dashboard bootstraps a per-process token over a loopback-only endpoint.
- Remote setup paths are private and ownership-checked by VBL.
- Shared/install-daemon setups cannot be replaced by clients.
- A watch brief is history-free, carries no credentials and authorizes no
  remote cancellation; an MCP token cannot wake a DSH session it does not own.
- The out-of-band notifier is admin-scoped: an argv array with an absolute
  executable path, no shell and no interpolation, and the brief reaches the
  program over stdin or a file, never on the command line.
- The resource probe is read-only: it reads load, memory, disk and quota state
  and writes nothing on the server.

## 11. Troubleshooting

### Daemon does not answer

1. Check whether a modal dialog is blocking the CIW. The panel/status reports
   its title; click/answer it.
2. If the setup script was never loaded, use the printed `load("...")` line.
3. If the daemon was previously running, inspect the CIW for a busy command,
   crashed session, or changed port.
4. Do not blindly reinstall; the panel exposes the actual health reason.

### Deployment conflict

1. Read the conflict card; compare the shown versions.
2. Use **Overwrite** only when the existing generated bundle is stale/corrupt
   or the profile changed.
3. After overwrite, load the new setup line in the intended CIW.

### `Failed to fetch` in DSH

The client retries once after clearing a stale dashboard base/token, applies
request timeouts, and prefers the current page origin. Refresh the DSH page if
the dashboard server restarted.

### History shows loading

History content is fetched on expansion. A local timeout clears the loading
state; when the fetch succeeds, the code/result appears. If the backend is
unreachable, the failure is reported instead of hanging forever.

### SSH/OpenSSH issues

- Verify `ssh` is on `PATH` for the daemon tunnel; the connection backend
  defaults to Paramiko and can be switched to OpenSSH per connection.
- For jump hosts and non-standard ports, check the connection editor’s advanced
  network/role fields.
- Host-key conflicts require an explicit trust decision.

### A watch never fires

1. Read `virtuoso_bridge_watch_status task=<id>`: the recent samples say why —
   a metric that was not reported, a checker that still prints `running`, or a
   sample error.
2. A `stale` task keeps its reason: the connection is gone or disabled, the
   checker file disappeared, the runtime a `connect: true` checker needs stayed
   gone for three intervals, or the next sample is far overdue.
3. An `error` task stopped after three consecutive sample failures and keeps its
   last good sample; it is not cancelled.
4. A brief that shows `undelivered` reached the retry cap. Claim it with
   `virtuoso_bridge_watch_briefs` and ack it; do not rerun the work.
5. `the task watcher is unavailable` means the ledger could not be opened; read
   the plugin log.

## 12. Development

```powershell
node --check index.js
node --check client.js
node --check lib/manager.js
node --check lib/tools.js
node --check lib/watch/index.js
node --check lib/mcp/server.js
node --test tests/*.test.mjs
python -m py_compile runtime/vb_sidecar.py
python -m py_compile runtime/watch_probe.py
node --check runtime/vb_deploy.py
node scripts/prepare-vendor.mjs --verify-only
node scripts/check-no-private-data.mjs
node scripts/check-branch-privacy.mjs --worktree
node --test tests/*.test.mjs
npm pack --dry-run
```

`prepare-vendor.mjs --verify-only` confirms that the `virtuoso-bridge-lite/`
gitlink matches `virtuoso-bridge-lite.pin.json` and that `.gitmodules` configures
no branch (the same check the release workflow runs, and the full script runs
automatically as `prepack`); `check-no-private-data.mjs` is the public-release
guard for tokens, local paths and backup directories.
`check-branch-privacy.mjs` additionally scans the commit messages and the diff
the branch adds for server names, account names and home directories (the git
author/committer identity is exempt); `--worktree` includes uncommitted changes,
and CI supplies the base SHA and optional `VB_PRIVATE_NAMES` repository
variable. If that base commit is no longer in the checkout (a force-pushed or
rewritten branch), the check scans the commits since the previous release tag
instead of failing. `npm pack --dry-run` shows the packaged tarball contents
without publishing.

Client changes require a DSH page refresh; Host changes require reloading the
plugin. The plugin’s philosophy is to wrap existing VBL/DSH APIs rather than add
parallel infrastructure.

## 13. Limitations

- The plugin cannot load SKILL into a running CIW automatically.
- No Cadence or Spectre license/hardware is included.
- First install downloads Python dependencies.
- UI rendering depends on the DSH version and theme.
- Live SKILL/GUI behavior depends on the installed VBL version and CIW state.
- The watcher only observes: it dispatches no simulation, submits nothing and
  never cancels remote work.

## 14. License

MIT. `virtuoso-bridge-lite/` is the upstream virtuoso-bridge-lite git submodule
and retains upstream’s MIT license and attribution; the pinned commit, date and
license are recorded in `virtuoso-bridge-lite.pin.json`.
