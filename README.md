<p align="center">
  <img src="https://raw.githubusercontent.com/nekomona/dsh-virtuoso-bridge/main/site/assets/banner.svg" alt="dsh-virtuoso-bridge banner: the DeepSeek Harness plugin around Virtuoso Bridge, connecting an agent to the Cadence Virtuoso CIW" width="100%">
</p>

<h3 align="center">
  <a href="https://nekomona.github.io/dsh-virtuoso-bridge/">▶ <strong>Read the guide</strong></a>
</h3>

<p align="center">
  <a href="README.md"><b>English</b></a> &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6b45b9?style=flat-square" alt="MIT license"></a>
  <a href="https://www.npmjs.com/package/@nekomona/dsh-virtuoso-bridge"><img src="https://img.shields.io/npm/v/@nekomona/dsh-virtuoso-bridge?style=flat-square&color=bb667f" alt="npm version"></a>
  <a href="https://github.com/nekomona/dsh-virtuoso-bridge"><img src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-527c79?style=flat-square" alt="DeepSeek Harness plugin"></a>
</p>

**`dsh-virtuoso-bridge`** is a DeepSeek Harness plugin built around
[**Virtuoso Bridge**](https://github.com/Arcadia-1/virtuoso-bridge-lite), the
upstream tool that connects an agent to a **Cadence Virtuoso** CIW. The upstream
bridge owns the SSH tunnel, the daemon and the Python API; this plugin owns what
is left to the user:

* **One-click deployment** — pick a source and press **Install**: the plugin
  creates the isolated venv, installs the pinned bridge, verifies the import, and
  prepares and uploads the CIW daemon setup, leaving only the single
  `load("...")` line that has to run in the CIW.
* **Multi-session interop** — runtimes are process-wide, so every conversation,
  fork and subagent in the profile shares one tunnel and one daemon. Automatic
  sessions and workdir sub-instances are discovered and selected for you, and
  the right sidebar shows which session is attached to which runtime.
* **Shared SSH commands** — new connections use **SSH backend → paramiko** by
  default, sharing authenticated connections across script workers, the API
  and resource watchers; restart a runtime after changing an existing
  connection. OpenSSH profiles are not migrated automatically.
  See [transport scope, counters and troubleshooting](docs/command-broker.md).
* **Agent-ready surfaces** — the whole bridge API as one tool, batched Python in
  the same venv, and CIW warnings attached to every result.
* **Durable task watcher** — submit a long-horizon watch (one server metric, or a
  Python checker for a running simulation) instead of polling in a loop. The plugin
  samples on its own timer, keeps the task across Host restarts, shows the queue in
  the **Task queue** section, and wakes the submitting session with a brief when the
  criterion is met. The queue keeps active watches above collapsed history and shows the source and creation date. See [Spectre progress, ETA and optional MCP Codex wake](docs/spectre-and-codex.md).
* **MCP endpoint** — the same managed runtime as a local Streamable HTTP MCP
  server for other agents. Every access token carries its own name, tool
  profile and authorization scope, the watch tasks are exposed as
  `vbridge_task_*` with task handles and a notification stream, and the settings
  page lists the issued tokens as one compact line each, with **Show** to bring
  a stored secret back and the sessions each one opened folded out underneath.
  Two switches
  in the configuration page keep the surface small: **Task watcher** turns the
  whole watch feature off and on, and **Also offer the stock MCP tool names**
  hides the verbs that only mirror the upstream MCP server. Each session is
  offered one way to read a brief, detected when it connects.

## The tools

| Tool | What the agent does with it |
| --- | --- |
| `virtuoso_bridge_runtime` | Saves connections, discovers daemons, trusts host keys, starts and stops the managed tunnel, deploys the CIW setup |
| `virtuoso_bridge_api` | Describes and calls any Python object: schematics, layouts, libraries, symbols, Maestro, Spectre |
| `virtuoso_bridge_script` | Run local Python in a DSH sandbox in protected sessions. Workspace-write can request one unconfined bridge run. [Permissions](docs/plugin-guide.md#virtuoso_bridge_script) |
| `virtuoso_bridge_setup` | Installs, repairs and diagnoses that venv from the bundled, local or git source, and manages caches |
| `virtuoso_bridge_watch_*` | Submits a watch (`wait_for_resource` or `wait_for_simulation`), lists and cancels tasks, claims and acks briefs, runs the stale check and the out-of-band notifier |

Everything else is DSH UI: a **Virtuoso Bridge** configuration page in the left
sidebar (connections, agents and the watch **Task queue**), and a **Bridge
runtime** panel on the right showing connections, daemons and agent activity.

## Quick start

```text
Install the DSH bundle `@nekomona/dsh-virtuoso-bridge`.
```

Then open the **Virtuoso Bridge** configuration page in the left sidebar, press
**Install**, add a server connection and press **Start**. The first CIW needs the
printed `load("...")` line once; after that the runtime reports `running` on its
own.

## Documentation

* [Getting started](https://nekomona.github.io/dsh-virtuoso-bridge/getting-started.html) — install, first setup, a first running daemon
* [Connections](https://nekomona.github.io/dsh-virtuoso-bridge/connections.html) — fixed ports, automatic sessions, host keys, credentials, deployment
* [Agent tools](https://nekomona.github.io/dsh-virtuoso-bridge/agent-tools.html) — every action and argument
* [Workflows](https://nekomona.github.io/dsh-virtuoso-bridge/workflows.html) — Maestro jobs, dialogs, history, CIW diagnostics
* [Runtime](https://nekomona.github.io/dsh-virtuoso-bridge/runtime.html) — states, the Host-owned tunnel, panels, isolation, caches
* [Troubleshooting](https://nekomona.github.io/dsh-virtuoso-bridge/troubleshooting.html) — triage, trust, dialogs, limits

The published guide is bilingual; every chapter also has a `.zh-CN.html` twin. For
offline reading, [`docs/plugin-guide.md`](docs/plugin-guide.md) carries the same
material with architecture, development and limitation notes.

[Reduce agent context with optional hybrid DSH and MCP tools](docs/context-budget.md)

## Thanks

Built on [Virtuoso Bridge](https://github.com/Arcadia-1/virtuoso-bridge-lite)
(`virtuoso-bridge-lite`), which does the SSH, daemon and SKILL work; this
repository is only its DeepSeek Harness wrapper. It is pinned as the
`virtuoso-bridge-lite/` git submodule and recorded with its commit, date and
license in [`virtuoso-bridge-lite.pin.json`](virtuoso-bridge-lite.pin.json).
Both projects are MIT licensed. Cadence and Virtuoso are trademarks of Cadence
Design Systems, Inc.; this plugin is not affiliated with Cadence.
