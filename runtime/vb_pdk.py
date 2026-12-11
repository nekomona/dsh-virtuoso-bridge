#!/usr/bin/env python3
"""Server-local PDK discovery for the plugin's script namespace.

The upstream MCP adapter exposes list_pdk/search_pdk/describe_pdk. This module
gives the plugin's virtuoso_bridge_script jobs the same operations without
requiring the MCP adapter:

* roots come from VB_PDK_ROOTS (path-separated) or ~/pdks;
* DEFINE/INCLUDE/SOFTINCLUDE lines are read from cds.lib in the current
  directory, every VB_CDS_LIB entry, and ~/cds.lib;
* a library is a directory with cdsinfo.tag or tech.db (under a root,
  libs.ref or libs); a cell is a subdirectory containing data.dm; views are
  that cell's subdirectories;
* the index is cached for one hour. Call the functions with refresh=True to
  rebuild it.

Everything here reads the local filesystem of the machine running the script.
A PDK that exists only on a remote host is not visible; use the client/library
targets for the running Virtuoso session instead.
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any

__all__ = [
    "pdk_roots",
    "list_pdk",
    "search_pdk",
    "describe_pdk",
]

_PDK: dict[str, Any] = {"at": 0.0, "libs": []}
_PDK_TTL = 3600.0
_PDK_MAX_CELLS = 20000


def _env_paths(name: str) -> list[Path]:
    """Split a path-separated environment variable into resolved paths."""
    raw = os.environ.get(name, "")
    out: list[Path] = []
    for part in raw.split(os.pathsep):
        text = part.strip()
        if not text:
            continue
        try:
            path = Path(os.path.expanduser(text)).resolve()
        except OSError:
            continue
        if path not in out:
            out.append(path)
    return out


def pdk_roots() -> list[Path]:
    """PDK roots. VB_PDK_ROOTS wins; otherwise ~/pdks."""
    roots = _env_paths("VB_PDK_ROOTS")
    if not roots:
        roots = [Path.home() / "pdks"]
    return roots


def _cds_lib_files() -> list[Path]:
    """cds.lib files to read, in order: cwd, VB_CDS_LIB extras, home."""
    return [Path.cwd() / "cds.lib", *_env_paths("VB_CDS_LIB"), Path.home() / "cds.lib"]


def _expand_vars(text: str, base: Path) -> str:
    """Expand shell-style variables in one cds.lib path token."""
    import re

    cds = os.environ.get("CDS_INST_DIR") or os.environ.get("CDSHOME") or "/opt/cadence"
    guess_pdk = str(base.parent.parent) if base.parent.name == "setup" else str(base.parent)
    table = {
        "CDS": cds,
        "CDS_INST_DIR": cds,
        "PDK_DIR": guess_pdk,
        "HOME": os.path.expanduser("~"),
        "CWD": str(Path.cwd()),
    }

    def replacement(match: Any) -> str:
        key = match.group(1) or match.group(2)
        return os.environ.get(key, table.get(key, match.group(0)))

    value = re.sub(
        r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)",
        replacement,
        text.strip().strip('"'),
    )
    return os.path.expanduser(value)


def _parse_cds_lib(path: Path, seen: set[str] | None = None) -> dict[str, str]:
    """Resolve local DEFINEs and recursive INCLUDE/SOFTINCLUDE without cycles."""
    out: dict[str, str] = {}
    if seen is None:
        seen = set()
    try:
        resolved = path.resolve()
    except OSError:
        return out
    key = str(resolved)
    if key in seen or not path.is_file():
        return out
    seen.add(key)
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return out
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(maxsplit=2)
        keyword = parts[0].upper()
        if keyword == "DEFINE" and len(parts) >= 3:
            lib_path = Path(_expand_vars(parts[2], path))
            if not lib_path.is_absolute():
                lib_path = path.parent / lib_path
            try:
                out[parts[1]] = str(lib_path.resolve())
            except OSError:
                out[parts[1]] = str(lib_path)
        elif keyword in ("INCLUDE", "SOFTINCLUDE") and len(parts) >= 2:
            include = Path(_expand_vars(" ".join(parts[1:]), path))
            if not include.is_absolute():
                include = path.parent / include
            out.update(_parse_cds_lib(include, seen))
    return out


def _oa_cells(lib: Path, cap: int = _PDK_MAX_CELLS) -> dict[str, list[str]]:
    """Map cell -> sorted views for one OA library directory."""
    cells: dict[str, list[str]] = {}
    try:
        entries = list(lib.iterdir())
    except OSError:
        return cells
    for cell in entries:
        if len(cells) >= cap:
            break
        if not cell.is_dir() or cell.is_symlink():
            continue
        try:
            kids = list(cell.iterdir())
        except OSError:
            continue
        names = [kid.name for kid in kids]
        if "data.dm" not in names:
            continue
        cells[cell.name] = sorted(kid.name for kid in kids if kid.is_dir())
    return cells


def _looks_like_lib(path: Path) -> bool:
    return path.is_dir() and ((path / "cdsinfo.tag").exists() or (path / "tech.db").exists())


def _pdk_index(*, refresh: bool = False) -> list[dict[str, Any]]:
    now = time.monotonic()
    if not refresh and _PDK["libs"] and now - _PDK["at"] < _PDK_TTL:
        return _PDK["libs"]

    defines: dict[str, str] = {}
    for cds in _cds_lib_files():
        defines.update(_parse_cds_lib(cds))

    roots = list(pdk_roots())
    for value in defines.values():
        path = Path(value)
        if not path.is_dir():
            continue
        root = path if _looks_like_lib(path) else path.parent
        if root.is_dir() and root not in roots:
            roots.append(root)

    candidates: dict[str, Path] = {}
    for name, value in defines.items():
        path = Path(value)
        if _looks_like_lib(path):
            candidates[name] = path

    for root in roots:
        if not root.is_dir():
            continue
        for sub in ("", "libs.ref", "libs"):
            base = root / sub if sub else root
            if not base.is_dir():
                continue
            try:
                kids = list(base.iterdir())
            except OSError:
                continue
            for kid in kids:
                if kid.is_dir() and not kid.is_symlink() and kid.name not in candidates:
                    if _looks_like_lib(kid):
                        candidates[kid.name] = kid

    libs: list[dict[str, Any]] = []
    for name in sorted(candidates):
        path = candidates[name]
        if not path.is_dir():
            continue  # stale DEFINE: hide it, do not fail the whole lookup
        libs.append({"name": name, "path": str(path), "cells": None})
    _PDK["libs"] = libs
    _PDK["at"] = now
    return libs


def _pdk_sidecar(path: Path, target: str, exts: tuple[str, ...] = ()) -> list[str]:
    """Find models/setup near a library by walking up to four levels."""
    here = path
    for _ in range(4):
        candidate = here / target
        if candidate.is_dir():
            if not exts:
                return [str(candidate)]
            return sorted(
                str(item)
                for item in candidate.rglob("*")
                if item.is_file() and item.suffix.lower() in exts
            )[:20]
        here = here.parent
    return []


def _cells_for(name: str) -> dict[str, list[str]]:
    for lib in _pdk_index():
        if lib["name"] == name:
            if lib["cells"] is None:
                lib["cells"] = _oa_cells(Path(lib["path"]))
            return lib["cells"]
    raise ValueError(f"unknown PDK lib: {name}")


def list_pdk(*, refresh: bool = False) -> dict[str, Any]:
    """List server-local PDK libraries and lightweight per-library facts."""
    rows: list[dict[str, Any]] = []
    for lib in _pdk_index(refresh=refresh):
        path = Path(lib["path"])
        cells = _cells_for(lib["name"])
        symbols = sum(1 for views in cells.values() if "symbol" in views)
        models = [
            Path(item).name
            for item in _pdk_sidecar(path, "models", (".pm", ".lib", ".scs", ".model"))[:8]
        ]
        tech_db = (path / "tech.db").exists()
        kind = "pdk" if (tech_db or models) else ("stdcell" if len(cells) > 50 else "user")
        rows.append(
            {
                "lib": lib["name"],
                "path": str(path),
                "kind": kind,
                "cells": len(cells),
                "symbols": symbols,
                "tech_db": tech_db,
                "models": models,
            }
        )
    return {
        "ok": True,
        "scope": "server-local filesystem",
        "roots": [str(root) for root in pdk_roots()],
        "libs": rows,
    }


def search_pdk(query: str, lib: str | None = None, limit: int = 20) -> dict[str, Any]:
    """Find cells by name across server-local PDK libraries."""
    text = str(query or "").strip().lower()
    if len(text) < 2:
        raise ValueError("query must be at least 2 characters")
    try:
        bound = max(1, min(int(limit), 200))
    except (TypeError, ValueError):
        bound = 20

    libs = _pdk_index()
    if lib:
        libs = [entry for entry in libs if entry["name"] == lib]
        if not libs:
            raise ValueError(f"unknown PDK lib: {lib}")

    hits: list[dict[str, Any]] = []
    for entry in libs:
        for cell, views in sorted(_cells_for(entry["name"]).items()):
            if text in cell.lower():
                hits.append({"lib": entry["name"], "cell": cell, "views": list(views)})
                if len(hits) >= bound:
                    break
        if len(hits) >= bound:
            break
    return {
        "ok": True,
        "query": query,
        "lib": lib or None,
        "hits": hits,
        "truncated": len(hits) >= bound,
    }


def describe_pdk(lib: str) -> dict[str, Any]:
    """Inspect one server-local PDK library: path, cells, views, techfile, models."""
    name = str(lib or "").strip()
    if not name:
        raise ValueError("lib is required")
    path: Path | None = None
    for entry in _pdk_index():
        if entry["name"] == name:
            path = Path(entry["path"])
            break
    if path is None:
        raise ValueError(f"unknown PDK lib: {name}")

    cells = _cells_for(name)
    views: dict[str, int] = {}
    for cell_views in cells.values():
        for view in cell_views:
            views[view] = views.get(view, 0) + 1
    models = _pdk_sidecar(path, "models", (".pm", ".lib", ".scs", ".model"))
    setup_dirs = _pdk_sidecar(path, "setup")
    display_drf = next(
        (
            str(Path(directory) / "display.drf")
            for directory in setup_dirs
            if (Path(directory) / "display.drf").exists()
        ),
        "",
    )
    return {
        "ok": True,
        "lib": name,
        "path": str(path),
        "cells": len(cells),
        "views": views,
        "tech_db": (path / "tech.db").exists(),
        "display_drf": display_drf,
        "models": models,
        "sample_cells": sorted(cells)[:12],
    }
