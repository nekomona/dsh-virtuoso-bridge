# PDK helpers in scripts

Managed bridge jobs expose the following helpers; sandboxed local runs do not inject them. See [script permissions](plugin-guide.md#virtuoso_bridge_script).

The plugin's script tool (`virtuoso_bridge_script`) exposes the three PDK
operations that upstream's MCP adapter provides, without requiring the MCP
adapter:

| Helper | Purpose |
| --- | --- |
| `list_pdk(*, refresh=False)` | List server-local PDK libraries with path, kind, cell/symbol counts, techfile and model files |
| `search_pdk(query, lib=None, limit=20)` | Find cells by name fragment across the indexed libraries |
| `describe_pdk(lib)` | Inspect one library: path, cells, view histogram, techfile, display.drf, models, sample cells |

They are available three ways inside a job:

```python
# direct names
print(list_pdk())
print(search_pdk("nmos", limit=5))
print(describe_pdk("MyPDK"))

# grouped object
print(pdk.list())
print(pdk.search("nmos", lib="MyPDK"))
print(pdk.describe("MyPDK"))
print(pdk.roots())
```

All three are synchronous and read-only.

## Where libraries come from

1. `VB_PDK_ROOTS`: a path-separated list of roots. Each root is scanned at
   its top level and under `libs.ref/` and `libs/`. When unset, the plugin uses
   `~/pdks`.
2. `cds.lib` files: `./cds.lib`, every path in `VB_CDS_LIB`, and
   `~/cds.lib`. `DEFINE`, `INCLUDE` and `SOFTINCLUDE` are resolved recursively
   with cycle protection; `$VAR`, `${VAR}`, `~` and relative paths are expanded.

A library is a directory with `cdsinfo.tag` or `tech.db`. A cell is a
subdirectory containing `data.dm`; its views are its subdirectories. The index
is cached for one hour; pass `refresh=True` to list_pdk to rebuild it.

## Output

`list_pdk()`:

```json
{
  "ok": true,
  "scope": "server-local filesystem",
  "roots": ["/path/to/pdks"],
  "libs": [
    {
      "lib": "MyPDK",
      "path": "/path/to/pdks/MyPDK",
      "kind": "pdk",
      "cells": 42,
      "symbols": 42,
      "tech_db": true,
      "models": ["models.scs"]
    }
  ]
}
```

`search_pdk()` returns `{ok, query, lib, hits:[{lib, cell, views}], truncated}`.
`describe_pdk()` returns `{ok, lib, path, cells, views, tech_db, display_drf,
models, sample_cells}`. An unknown library raises `ValueError`; a query shorter
than two characters raises `ValueError`.

## Scope and caveats

- These helpers read the **local filesystem of the machine running the job**.
  They do not query the running Virtuoso session and cannot see a PDK that
  exists only on a remote host. Use `client.library.list()` or
  `client.library.get()` for the live session.
- `cells` and `symbols` count OpenAccess directories found on disk, not
  libraries registered in the current Virtuoso session.
- The index is per job process. A long-lived worker keeps it until the TTL or
  an explicit `refresh=True`.
- No network access and no writes are performed.

## Example: find a cell, then open it

```python
client = connect()
found = search_pdk("nmos", lib="MyPDK", limit=10)
if not found["hits"]:
    raise SystemExit("no cell found")
cell = found["hits"][0]["cell"]
result = {"cell": cell, "views": found["hits"][0]["views"]}
```

## Relationship to the MCP tools

Upstream's optional MCP adapter exposes `list_pdk`, `search_pdk` and
`describe_pdk` as MCP tools. This plugin exposes the same operations inside
`virtuoso_bridge_script`; the future MCP server can also map its extended
`vb_list_pdk`/`vb_search_pdk`/`vb_describe_pdk` tools to these functions. The
helpers are intentionally local-only, matching upstream's server-local
semantics.
