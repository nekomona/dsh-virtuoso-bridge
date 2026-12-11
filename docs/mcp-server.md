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
| `core` (default) | 26 tools: inspection, lifecycle, setup, execution | coding agents |
| `extended` | 37 tools: core + domain verbs | schematic/layout/Spectre work |

| Scope | May do |
| --- | --- |
| `readOnly` (default) | Inspect state, connections, scripts, setup; read resources |
| `standard` | Start/stop the runtime, run SKILL/Python, call the API |
| `admin` | Everything above plus connections, host trust, install and cache changes |

The default is `readOnly`. `standard` grants code execution in the bridge
venv and SKILL in the CIW.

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

Extended domain verbs: `vb_list_libraries`, `vb_list_cells`,
`vb_check_schematic`, `vb_screenshot`, `vb_simulate`,
`vb_read_waveform`, `vb_search_docs`, `vb_lookup_skill`,
`vb_describe_skill`, `vb_load_file`, `vb_ciw`.

`vb_api_call` reaches any public bridge Python method; `vb_script_run` runs
batched Python with `connect()`, `emit()` and the PDK helpers
(`list_pdk()`, `search_pdk()`, `describe_pdk()`).

## Resources and prompts

Resources: `virtuoso://status`, `virtuoso://state`,
`virtuoso://connections`, `virtuoso://runtime/{id}`,
`skill://<name>/<path>` and `docs://agent-workflows`.

Prompts: `schematic-bringup`, `spectre-run`, `maestro-long-run` and
`connection-bringup`.

## Sessions

Every initialized client gets a session id (`Mcp-Session-Id`). The settings
card lists sessions with the client name/version, call count and last activity.
Close one session or all sessions there. Rotating or revoking the token closes
every session. Idle sessions expire after 30 minutes.

## Security

- Loopback only: a non-loopback peer is rejected even with a valid token.
- Bearer token, stored hashed; rotate from the card. The token is shown once.
- Browser cross-site requests are not accepted; this endpoint is for local
  processes, not web pages.
- `admin` operations are the substitute for DSH permission cards; grant it only
  to agents you would give Full access to this DSH profile.
- Secrets passed to `vb_save_connection` are write-only and never returned.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| HTTP 404 | MCP is disabled, or the URL path is wrong |
| HTTP 401 | No token configured, or the bearer token is stale |
| HTTP 403 | The request did not come from loopback |
| HTTP 415 | Missing `Content-Type: application/json` |
| Connection refused | DSH is not running, or the port changed |
| Tool missing from `tools/list` | The profile or scope excludes it |

The MCP server needs the DSH web server. If the plugin reports that the web
server is unavailable, the endpoint is disabled; run DSH with its web UI and
reload the plugin.
