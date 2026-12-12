# Task watcher and handoff mechanism — implementation plan

Status: plan only. No implementation has started. Every checkpoint below needs an explicit
go-ahead before its code is written, and no commit is made without one.

Branch: `feat/task-watcher`.

## 1. Scope

The plugin grows a first-class **task watcher**: an agent submits a *watch request*, the Host
polls on its behalf, and the agent is woken with a deterministic brief when a criterion is met.
This replaces the ad-hoc watcher scripts in `simulation-preview/` with a managed mechanism.

In scope:

1. A **durable ledger** that survives Host restarts, with stale detection and cleaning.
2. A **scheduler** that dispatches no simulations and offers exactly two request types:
   - `wait_for_resource` — poll a server resource at a configured interval; wake when a
     declarative predicate holds for N consecutive samples.
   - `wait_for_simulation` — accept a *checker script*, test-run it at submit, tell the agent
     the simulation is being watched, then poll by running that checker per watched simulation
     at a configured interval and wake when a finishing criterion (`finished` or `failed`) is met.
3. **Per-connection** task management, and a **task queue** in the right sidebar.
4. **Wake delivery** for DSH sessions (native follow-up) and for non-DSH agents over MCP.

Out of scope, deliberately: dispatching or submitting simulations; a bundled skill; the
ticket/turn handoff protocol from the reference scripts; any new npm dependency; any new
persistence engine (JSON files only); a second HTTP transport beyond the optional MCP stream in
checkpoint CP9.

## 2. Architecture

```
agent tool / MCP tool / dashboard action
        │  submit, cancel, list, claim, ack, sweep
        ▼
lib/watch/index.js  ── createTaskWatcher({ ctx, manager, store, log, dataDir })
        │
        ├── ledger.js      durable records, leases, retention        (CP1, CP2)
        ├── predicates.js  resource metric evaluation, consecutive   (CP3)
        ├── checker.js     checker contract parse and validation     (CP4)
        ├── scheduler.js   one armed timer, per-task sampling, briefs (CP3)
        ├── wake.js        DSH follow-up delivery                    (CP6)
        └── notify.js      out-of-band argv/file notifier (admin)    (CP10)
        │
        ▼
manager  ── connection/runtime plumbing, one-shot helper runner, getState(), performAction()
        │
        ▼
client.js sidebar  ── Task queue section, grouped per connection  (CP7)
lib/mcp/*           ── vb_task_* tools, resources, ladder levels   (CP8, CP9, CP10)
```

Invariants that hold across all checkpoints:

- The ledger is authoritative. An MCP session, a DSH agent and a dashboard tab are only
  delivery channels; none of them owns a task.
- Exactly one brief per task per criterion. Delivery attempts are recorded outside the ledger
  transaction, as in the reference `handoff.py`.
- A brief is history-free and ends with one fixed resume instruction, so a client that lost its
  context still acts correctly. A test asserts that the brief text does not depend on how many
  samples were taken.
- A wake never carries credentials and never authorizes cancelling anything remote.
- Nothing is auto-cancelled because delivery failed. Undeliverable briefs become visible state.
- Every fire-and-forget promise goes through the manager's background wrapper; an unhandled
  rejection must never fail a Host load.

## 3. Durable ledger

### 3.1 Files

One file per connection, written atomically with the existing `writeJson` helper (temp file plus
rename):

```
<dataDir>/tasks/<connectionId>.json
```

`package.json` `files` gains `lib/watch/*.js` so the new modules ship; `runtime/*.py` already
covers the probe helper.

### 3.2 Records

```jsonc
{
  "version": 1,
  "connectionId": "conn_...",
  "updatedAt": 0,
  "tasks": [
    {
      "id": "task_...",
      "connectionId": "conn_...",
      "subInstanceId": "",
      "kind": "wait_for_resource",          // or "wait_for_simulation"
      "state": "watching",                  // see 3.3
      "createdAt": 0,
      "updatedAt": 0,
      "origin": { "kind": "dsh", "agentId": "...", "sessionId": "..." },
      "request": { },                       // predicate or checker spec, see 5
      "pollIntervalMs": 60000,
      "nextSampleAt": 0,
      "consecutive": 0,
      "requiredConsecutive": 2,
      "samples": [ ],                       // ring of the last 20
      "lastError": "",
      "staleReason": "",
      "briefIds": [ ],
      "terminal": null                      // { criterion, at, sampleIndex }
    }
  ],
  "briefs": [
    {
      "id": "brief_...",
      "taskId": "task_...",
      "criterion": "finished",              // finished | failed | resource-met
      "state": "pending",                   // see 3.4
      "createdAt": 0,
      "body": "...",
      "attempts": 0,
      "lease": null,                        // { id, owner, expiresAt }
      "ackedAt": 0
    }
  ],
  "deliveries": [
    { "briefId": "brief_...", "channel": "dsh.followup", "target": "...", "at": 0, "outcome": "ok", "error": "" }
  ]
}
```

`deliveries` is bounded (last 100 per connection) and is append-only evidence, not state.

### 3.3 Task states

```
submitted ─► watching ─► satisfied ─► delivered
                │            │
                │            └─► undelivered        (retry cap reached; brief stays visible)
                ├─► error                          (repeated sample failures; keeps last good sample)
                ├─► stale                          (see 4)
                └─► cancelled
```

`satisfied` means a criterion was met and a brief exists; `delivered` means a brief was acked.
A task never returns to `watching` after `satisfied`: one criterion, one brief, one wake.

### 3.4 Brief states and leases

```
pending ──claim──► leased ──ack──► acked
   ▲                  │
   └──lease expired───┘        (attempts + 1; at the cap → undelivered)
```

- `claim` returns `{ briefId, leaseId, leaseExpiresAt }`. A brief leased by a live owner is not
  handed to a second claimer.
- `ack` is idempotent and is the only transition to `acked`.
- Lease owners are process-bound. After a Host restart every lease is void and its brief returns
  to `pending`, with a `recoveredAt` marker, so nothing is lost and nothing is double-sent.

### 3.5 Write and recovery rules

- Flush on every state transition (submit, criterion met, claim, ack, cancel, sweep, stale) and
  debounce sample appends (250 ms) to bound write amplification.
- On load, coerce and repair rather than discard:
  - `watching` tasks resume with `nextSampleAt = now`.
  - a task caught mid-sample becomes `watching` with `lastError` set to an interrupted marker.
  - leased briefs return to `pending` (3.4).
  - unknown states and unparsable records are moved to a `rejected` list in the same file and
    reported, never silently dropped.
- Reads tolerate a missing file, a truncated file and an unknown `version`.

## 4. Stale detection and cleaning

Classification runs at load and on every sweep (timer, tool, MCP tool, dashboard action):

| Reason | Condition | Action |
| --- | --- | --- |
| `connection-missing` | the connection row is gone | stop polling, keep briefs, mark stale |
| `connection-disabled` | `enabled === false` | same |
| `runtime-gone` | no runtime for the connection for 3 consecutive intervals | same |
| `checker-missing` | checker source unreadable or rejected on reload | same |
| `overdue` | `nextSampleAt` older than `max(3 × interval, 15 min)` | same |
| `undelivered` | brief retry cap reached | task `undelivered`, brief kept |

Rules:

- A stale task stops sampling, keeps its last sample, its reason and its pending briefs, and is
  listed in the sidebar. Cleaning is an explicit action (`task.clean`), not a side effect.
- The sweep trims sample rings, drops deliveries beyond the bound, and removes terminal tasks
  older than the retention window (default 7 days). It never removes a pending brief.
- **Script jobs:** `loadJobs` currently coerces a job that was running before a restart to
  `failed`. The watcher needs an honest signal, so CP2 changes that to `interrupted` (still not
  running, still never resumed) and surfaces it in the job list. This is a visible behavior
  change and is called out in the checkpoint.

## 5. Scheduler

### 5.1 Timer

One in-Host timer for the whole watcher. The scheduler computes the earliest `nextSampleAt` and
arms a single `setTimeout` for it, so there is no drift and no timer per task. The timer is
unref'd, stopped on dispose, and re-armed after every tick. Clock and timer functions are
injected so tests never sleep.

### 5.2 Sampling

- At most one in-flight sample per task; a due task with a sample still running is skipped and
  the skip is recorded.
- Global cap of 4 concurrent samples, and a per-connection cap of 2.
- Each sample appends `{ at, ok, status, error, durationMs }` to the ring and updates
  `consecutive`.
- Three consecutive sample errors move the task to `error`; the task keeps its last good sample
  and is not cancelled.

### 5.3 `wait_for_resource`

- Metrics come from a new one-shot helper, `runtime/watch_probe.py`, run through the manager's
  existing helper pattern (isolated interpreter flags, owned child environment, last-stdout-line
  JSON): `load1`, `load5`, `memFreeBytes`, `diskFreeBytes` (per path), `diskFreeRatio`,
  `quotaState`.
- Predicate: `{ metric, path, op, value }` with `op` in `>=`, `>`, `<=`, `<`, `==`.
- `requiredConsecutive` defaults to 2, maximum 10. The counter resets on any failing sample.
- Criterion `resource-met` fires once, when the counter reaches the requirement.

### 5.4 `wait_for_simulation`

- The checker is Python run in the bridge venv with the same helpers as the script tool
  (`connect()`, `emit()`, PDK helpers).
- Contract: the **last stdout line** must be a JSON object with `state` in
  `running | finished | failed | unknown` and a `summary` string; `progress` and `details` are
  optional. Anything else is a contract violation.
- Submit runs the checker **once** before accepting the task:
  - contract violation, non-zero exit or timeout → the task is rejected, with the output tail in
    the error, and nothing is stored;
  - valid and already terminal → the task is created and a brief is produced immediately, and
    the submit result says so;
  - valid and running → the task is created and the result tells the agent the simulation is
    being watched, with `pollIntervalMs` and `nextSampleAt`.
- Poll interval bounds: minimum 10 s, maximum 1 h, default 60 s.
- Criteria default to `finished` and `failed`; a submit may narrow them but not add others.
- Checker runs reuse the script execution path so venv, connection and cancellation semantics do
  not diverge, with an `ephemeral` option: the sample job is not persisted as a job record and
  does not consume the job-history bound, and only its parsed status enters the task ring.

## 6. Wake delivery

### 6.1 DSH sessions (CP6)

1. Resolve the agent: `agents.get(sessionId)`, else `sessionController.resolveAgent(sessionId)`.
2. Refuse a delegated target (`delegationDepth > 0`, read from session persistence) and an
   archived session; for a subagent target, resolve the tree root and deliver there.
3. Build the message with the host message factory through a **lazy** dynamic import, so the
   test suite and non-DSH environments never load a DSH package. Declare the message source kind
   by module augmentation. If the import fails, record the failure and leave the brief pending.
4. Queue an ordinary follow-up turn, then flush the session; a failed flush is a delivery
   failure, not a lost brief.
5. Run the delivery inside the host's "without initiator" wrapper.
6. Record the attempt outside the ledger transaction. A brief that already has an `ok` delivery
   for a channel is not re-sent automatically; it shows as delivered-unacked.

### 6.2 Non-DSH agents over MCP

The endpoint is pull-only today (POST, DELETE and OPTIONS; a GET returns 405), advertises no
push capability, and its sessions expire after 30 idle minutes. So a wake is designed as a
durable brief plus optional channels, never as a push that assumes a live connection.

| Level | Mechanism | Client requirement | Checkpoint |
| --- | --- | --- | --- |
| L0 | durable inbox plus pull (`vbridge_task_briefs`) | any client | CP8 |
| L1 | long-poll on the existing POST transport (`vbridge_task_wait`) | tolerates a held tool call | CP8 |
| L2 | MCP tasks: handle at submit, poll status, fetch result | tasks extension support | CP9 |
| L3 | server-initiated notifications on a GET stream | opens and keeps a stream | CP9 |
| L4 | out-of-band argv/file notifier | a queue or resume CLI, or a watched file | CP10 |
| L5 | sampling request to the client model | declares sampling support | not planned |

L5 is deliberately not planned: it depends on a client capability the server does not read today
and it is deprecated in the current protocol revision. Add it only if a specific target client
needs it.

Session-lifetime rules for every level:

- A task is owned by the ledger row plus token scope, never by a session.
- A brief whose originating session expired stays `pending` and is claimable by the next session.
- Rotating or revoking the token closes sessions but keeps tasks and briefs; they become
  claimable again as soon as a valid token returns.
- A returning client is told at `initialize` that briefs are pending, so reconnect self-heals.

## 7. Agent-facing surface

### 7.1 DSH tools (`lib/tools.js`)

| Tool | Purpose |
| --- | --- |
| `virtuoso_bridge_watch_submit` | submit a resource or simulation watch request |
| `virtuoso_bridge_watch_list` | tasks for a connection with state, next sample and brief state |
| `virtuoso_bridge_watch_status` | one task with recent samples |
| `virtuoso_bridge_watch_cancel` | cancel a task |
| `virtuoso_bridge_watch_briefs` | claim pending briefs (pull fallback when a wake is unavailable) |
| `virtuoso_bridge_watch_ack` | ack a claimed brief |
| `virtuoso_bridge_watch_sweep` | run the stale check now |

The prompt section's current policy line — that agents must not expect a plugin-side runner, job
store, dialog manager or scheduler — is rewritten, together with its echoes in
`docs/agent-workflows.md` and `docs/mcp-interface-plan.md`.

### 7.2 MCP surface (`lib/mcp/*`)

| Tool | minScope | profile | Rate limit |
| --- | --- | --- | --- |
| `vbridge_task_submit` | `standard` | `core` | 6 per minute |
| `vbridge_task_list` | `readOnly` | `core` | default |
| `vbridge_task_status` | `readOnly` | `core` | default |
| `vbridge_task_cancel` | `standard` | `core` | 12 per minute |
| `vbridge_task_briefs` | `readOnly` | `core` | 60 per minute |
| `vbridge_task_wait` | `readOnly` | `core` | 30 per minute, at most 4 concurrent waiters per token |
| `vbridge_task_ack` | `readOnly` | `core` | 60 per minute |
| `vbridge_task_sweep` | `admin` | `core` | 2 per minute |

Claim and ack are ledger bookkeeping with no external effect, so they stay `readOnly`; only
submit, cancel and the notifier touch anything outside the ledger.

Also: resources `virtuoso://tasks` and `virtuoso://tasks/{taskId}`; a `simulation-watch` prompt;
new rate-limit entries; server instructions that say how to wait, that a long-poll timeout means
"no brief yet", and that a brief never authorizes a remote cancellation. Tool handlers record
the calling session instead of the constant `mcp` agent id.

## 8. Sidebar task queue (CP7)

A **Task queue** section in the right panel, grouped per connection with the existing grouping
helpers. Each row shows kind, state pill, next sample as a relative time, consecutive progress
(for example 2 of 3), the last sample summary, brief state, and the actions Cancel, Clean and
Show brief.

Constraints from the existing client tests, which must stay green:

- `plugin.inject` stays exactly `['slots','locale','layout','sidebarRight','sidebarRightTabs']`.
- One stylesheet, still containing the composer-opener rule; no panel owns the style element.
- The two tool-view registrations stay exactly the script and API cards.
- The six exported test helpers stay exported.
- Only the React APIs the test stubs provide may be used, so no new hooks.
- Labels go through the existing inline `en`/`zh` maps.

Task data reaches the panel through `manager.getState()`, bounded per connection, so the existing
state stream and polling fallback carry it with no new transport.

## 9. Security and privacy constraints

- Loopback-only plus hashed bearer token stays in front of every new method, including the
  optional stream.
- Briefs are history-free, contain no credentials and no secrets from saved connections, and are
  capped at about 8 KiB; a larger body is stored and referenced by pointer.
- The notifier is `admin`-scoped: argv array, no shell, no interpolation, absolute executable
  path, brief delivered over stdin or a file and never on the command line.
- An MCP token must not be able to wake a DSH session it does not own.
- New files and commit messages must pass both release guards: no ISO timestamps in prose, no
  home directories, no non-loopback addresses, no quoted credential assignments, and
  placeholder hosts only.

## 10. Testing strategy

- `node --test tests/*.test.mjs`, no new dependencies, `node:test` plus `node:assert/strict`.
- Clocks, timers and process runners are injected; tests never sleep and never spawn a real
  remote process.
- Ledger tests use a temporary directory.
- MCP tests extend `tests/mcp-fixtures.mjs` with a fake task watcher.
- Client tests load `client.js` with the existing stubs.
- Every checkpoint ends with `npm test`, the tracked-file guard and the branch guard including
  the worktree.

## 11. Checkpoints

Each checkpoint is one commit. A checkpoint is done when its tests exist, the full suite is
green and both guards are clean. Suggested messages are conventional-commit style.

### CP0 — this plan

- Files: `docs/task-watcher-plan.md`.
- Tests: none new; suite unchanged.
- Verify: `npm test`, `node scripts/check-no-private-data.mjs`,
  `node scripts/check-branch-privacy.mjs --worktree`.
- Commit: `docs: plan the task watcher and handoff mechanism`.

### CP1 — ledger core

- Files: `lib/watch/ledger.js`, `lib/watch/ids.js`, `package.json` (`files`).
- Tests: `tests/watch-ledger.test.mjs`
  - round-trip persistence and atomic replace;
  - task and brief state machines, including no return to `watching` after `satisfied`;
  - claim, lease expiry and idempotent ack;
  - restart recovery: leases void, briefs back to `pending`, `watching` resumed;
  - unparsable and unknown-version records land in `rejected`;
  - retention trims rings and deliveries without touching pending briefs.
- Commit: `feat(watch): add the durable per-connection task ledger`.

### CP2 — stale detection and cleaning

- Files: `lib/watch/stale.js`, `lib/manager.js` (`loadJobs` interrupted state).
- Tests: `tests/watch-stale.test.mjs`
  - each stale reason in the table is classified;
  - a stale task stops sampling and keeps its briefs and last sample;
  - cleaning removes only terminal tasks past retention;
  - a pre-restart running script job becomes `interrupted`, not `failed`, and is not resumed.
- Commit: `feat(watch): classify and clean stale tasks and interrupted jobs`.

### CP3 — scheduler core

- Files: `lib/watch/scheduler.js`, `lib/watch/predicates.js`.
- Tests: `tests/watch-scheduler.test.mjs`
  - single armed timer, re-armed after each tick, no drift;
  - one in-flight sample per task, global and per-connection caps;
  - consecutive counter resets on a failing sample and fires once at the requirement;
  - three consecutive sample errors move the task to `error` without cancelling;
  - a criterion produces exactly one brief, and the brief text is identical regardless of sample
    count;
  - cancel and dispose stop the timer and leave no pending timer.
- Commit: `feat(watch): add the sampling scheduler and resource predicates`.

### CP4 — checker contract and resource probe

- Files: `lib/watch/checker.js`, `runtime/watch_probe.py`, `lib/manager.js`
  (probe runner, ephemeral script option).
- Tests: `tests/watch-checker.test.mjs`
  - last-stdout-line JSON accepted, everything else rejected with an output tail;
  - a terminal first run produces a brief immediately;
  - a rejected submit stores no task;
  - the ephemeral sample leaves no job record and does not consume the job-history bound.
  `tests/watch-probe.test.mjs`
  - the probe parses into the documented metric set;
  - a non-zero exit or timeout is a sample error, not a task failure.
- Commit: `feat(watch): run checker scripts and the server resource probe`.

### CP5 — manager wiring and DSH tools

- Files: `lib/watch/index.js`, `lib/manager.js` (init, dispose, emit, `getState`,
  `performAction`), `lib/tools.js` (seven tools plus the prompt policy rewrite).
- Tests: `tests/watch-tools.test.mjs` (each tool's success and failure shape, per-connection
  scoping, default connection), `tests/manager-tasks.test.mjs` (state payload is bounded and
  carries tasks; dashboard actions cancel, clean and sweep).
- Commit: `feat(watch): expose watch tasks to agents and the dashboard`.

### CP6 — DSH wake

- Files: `lib/watch/wake.js`, `lib/watch/index.js`.
- Tests: `tests/watch-wake.test.mjs`
  - agent resolution through both paths;
  - delegated and archived targets are refused, a subagent target resolves to its tree root;
  - a missing optional service degrades to an undeliverable brief, never a throw;
  - a failed session flush records a delivery failure and keeps the brief pending;
  - one wake per brief, no re-send when an `ok` delivery already exists;
  - no DSH package is imported at module load.
- Commit: `feat(watch): wake the submitting DSH session with a brief`.

### CP7 — sidebar task queue

- Files: `client.js`.
- Tests: `tests/client-tasks.test.mjs` (grouping per connection, row fields, actions,
  empty state), plus the existing `client-styles`, `client-instances` and `client-toolview`
  suites unchanged.
- Commit: `feat(watch): show the task queue in the sidebar`.

### CP8 — MCP surface, pull and long-poll

- Files: `lib/mcp/registry.js`, `lib/mcp/handlers.js`, `lib/mcp/resources.js`,
  `lib/mcp/prompts.js`, `lib/mcp/server.js` (rate limits, waiter cap, dynamic instructions).
- Tests: update `tests/mcp-registry.test.mjs` and `tests/mcp-server.test.mjs` counts; add
  `tests/mcp-tasks.test.mjs`
  - scope and profile filtering for the eight tools;
  - claim, lease and ack over MCP;
  - long-poll returns on a brief, on timeout and on socket close;
  - the waiter cap is enforced;
  - an expired session's brief stays claimable by a new session;
  - pending briefs are announced at `initialize`.
- Commit: `feat(mcp): expose watch tasks with pull and long-poll delivery`.

### CP9 — MCP tasks extension and notification stream

- Files: `lib/mcp/server.js`, `lib/mcp/protocol.js`.
- Tests: `tests/mcp-tasks.test.mjs` (handle at submit, status polling, result retrieval,
  cancellation, capability advertisement only when implemented), `tests/mcp-stream.test.mjs`
  (GET stream opens, receives a notification, cleans up on close; POST behavior unchanged;
  loopback and token checks still apply to the stream).
- Commit: `feat(mcp): add task handles and a notification stream`.

### CP10 — out-of-band notifier

- Files: `lib/watch/notify.js`, `lib/mcp/handlers.js`, `lib/tools.js`.
- Tests: `tests/watch-notifier.test.mjs`
  - admin scope required;
  - argv array, no shell, absolute executable path required;
  - the brief goes over stdin or a file, never on the command line;
  - a failing notifier records a delivery failure and keeps the brief pending.
- Commit: `feat(watch): add the admin out-of-band notifier`.

### CP11 — documentation and release guards

- Files: `docs/mcp-server.md`, `docs/agent-workflows.md`, `docs/plugin-guide.md`,
  `docs/plugin-guide.zh-CN.md`, `docs/mcp-interface-plan.md`, `README.md`, `README.zh-CN.md`.
- Tests: full suite plus both guards; confirm `npm pack --dry-run` includes `lib/watch/*.js` and
  `runtime/watch_probe.py`.
- Commit: `docs: document the task watcher and its wake paths`.

## 12. Risks and open decisions

| Risk | Mitigation |
| --- | --- |
| Sample jobs flood the script job list | ephemeral samples, parsed status only (CP4) |
| Long-poll holds sockets or trips a client tool timeout | cap `waitMs`, cap concurrent waiters, document that a timeout means "no brief yet" |
| A wake is lost because the client vanished | brief stays pending, retry cap, visible `undelivered` state |
| The Host restarts mid-sample | recovery rules in 3.5, `interrupted` job state in CP2 |
| The protocol's stream and session model keeps moving | stream is an accelerator; the ledger plus pull remains the baseline |
| The state payload grows | bounded task list per connection, rings and delivery bounds |

Decisions already taken: in-Host timer; no bundled skill; ledger per connection; two request
types only; one brief per criterion; no ticket protocol; pull is the baseline for MCP.

Still to confirm before CP4 and CP6:

1. The metric set in 5.3 is sufficient, or a metric is missing.
2. Checker runs may reuse the script execution path with an ephemeral option.
3. A DSH wake targets the submitting session, with tree-root fallback for a delegated session.
4. `loadJobs` may report `interrupted` instead of `failed` (CP2).
