# Bridge context and client compatibility

Release 1 keeps the named tools. DSH loads guidance through the `virtuoso-bridge` skill. MCP clients can call `vbridge_status` with `{"help":"connection"}` instead of querying live state. Other topics: `runtime`, `scripting`, `watch`. Omit `help` for normal status.

## Phase 4 — deferred schema discovery (Release 2 design only)

Some agents cache the initial tool list, ignore change notifications, or require fixed schemas. Keep the full static named catalog as the default fallback when support is absent or unknown. Do not require a refresh after initialization. Offer compact discovery only by opt-in; a fixed describe/call pair can return operation schemas as data without modifying the client's tool list. Keep the full catalog available for clients that cannot use generic arguments.

Test a client that lists tools only once alongside a refresh-capable client. Both must retain usable operations throughout the session. Recheck profile, scope, approval, sandbox and watch delivery gates on every invocation, even for cached schemas. Never treat discovery as authorization.
