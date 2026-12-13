# Bridge context and client compatibility

Both interfaces default to `hybrid` when no selection is stored. An explicit `full` setting survives upgrades. Each interface can be switched independently. This changes presentation, not permissions. Neither interface requires client-side schema refresh. No runtime is needed for discovery.

## DSH

In Virtuoso Bridge > Defaults, select **Use hybrid DSH tools**, save defaults, then restart DSH. Clear the checkbox and repeat to return to the original 12 tools. The persisted setting is `dshExposure`. The active catalog and skill are selected together at plugin activation.

Hybrid exposes seven native tools. Runtime (including status), script, API, setup and watch submission keep their names, arguments and handlers. No extra discovery step is needed. For other watches use:

- `virtuoso_bridge_watch_manage`: `action` is `list`, `status`, `cancel`, `briefs` or `ack`. Example: `{"action":"status","task":"task_123"}`. For acknowledgement include `brief` and `lease` after acting on the brief.
- `virtuoso_bridge_watch_admin`: `action` is `sweep`, `notify_show` or `notify_run`.

Send only the fields for the selected action. For clients that fill the entire schema, these two tools ignore fields belonging to sibling actions. For example, `status` and `cancel` use `task` and optional `connection`, not `state`, `limit`, `leaseMs`, `brief` or `lease`. `cancel` stops monitoring, not the remote job. `list` accepts a limit of 1–50; `briefs` accepts a lease of 1,000–3,600,000 ms. Omit optional identifiers rather than sending blanks. Invalid action arguments raise a tool error before any ledger access. This projection does not apply to scripts, watch submission or runtime configuration.

The `virtuoso-bridge` skill provides guidance on demand. Keep full mode for automation requesting the original watch names. The native design preserves existing permission checks, script/API cards and timeouts; it trades some potential savings for direct typed calls.

## MCP

In the enabled MCP server section, select **Use hybrid MCP tools** (`mcp.exposure`). Reconnect the client. Existing sessions keep their exposure; changes to scope and profile still apply on each request. For clients requiring strict nested schemas, clients that cannot send generic JSON objects, or integrations using the original tool names, leave this off or clear it and reconnect.

Call `vbridge_status` first. Pass `{"help":"connection"}` for guidance instead of live state; other topics are `runtime`, `scripting` and `watch`. Available API, script, brief delivery and acknowledgement tools remain directly callable. In handles mode use native `vbridge_task_submit` with `task: {}`. Wait and pull sessions submit via `vbridge_call`.

For other operations, the following are example `tools/call` params. Discovery is optional if you know the operation. The first request lists available deferred names, the second retrieves one schema, and the third actually starts or reuses a runtime. Use the original MCP name and structured arguments, not a JSON string.

```json
{"name":"vbridge_describe","arguments":{}}
```
```json
{"name":"vbridge_describe","arguments":{"operation":"vbridge_start"}}
```
```json
{"name":"vbridge_call","arguments":{"operation":"vbridge_start","arguments":{"connection":"example"}}}
```

Discovery does not grant permission. Execution checks the underlying operation against current session gates, validates arguments, and uses the original rate limits and handler. A rejected or unavailable approval is final. Never retry a timed-out mutation without checking status and request metadata.

## Offline benchmark

Run `node scripts/bench-context.mjs` from the repository. Sizes count serialized names, descriptions and input schemas, not provider tokens or transport metadata. MCP measurements use a simulated watcher with wait delivery and parity tools enabled. Handle delivery retains a larger native submission schema.

| Interface | Full chars | Hybrid chars | Reduction |
|---|---:|---:|---:|
| DSH | 14,590 | 6,645 | 54.5% |
| MCP readonly/readOnly | 4,131 | 2,280 | 44.8% |
| MCP core/readOnly | 6,533 | 3,321 | 49.2% |
| MCP core/standard | 16,331 | 5,094 | 68.8% |
| MCP extended/admin | 26,350 | 5,094 | 80.7% |

The nested start example adds 41 characters. Optional discovery of its schema costs 677 characters for the request plus one text result, before any extra inference turn. Clients may include both structured and text results. Caching, native tool search and rediscovery can change actual billing; compare representative conversations before switching a dedicated agent.
