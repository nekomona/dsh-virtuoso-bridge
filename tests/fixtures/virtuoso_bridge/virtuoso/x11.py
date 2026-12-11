"""``virtuoso_bridge.virtuoso.x11`` fixture: helper file only, no SSH.

The sidecar predeploys the helper itself: it must use the private-directory
prelude plus ``runner.upload`` and never call the upstream ``_ensure_helper``.
That upstream function still runs a bare ``mkdir -p``, which is exactly what
left the registry root at the ambient 0755 mode and broke the next discovery.
"""

from __future__ import annotations

from pathlib import Path

#: A real on-disk file the fake runner can "upload"; nothing reads its content.
_HELPER_SCRIPT = Path(__file__)

#: Filled if a caller reaches for the upstream fallback; a sidecar test asserts
#: this stays empty.
ENSURE_HELPER_CALLS: list[tuple[str, str | None]] = []


def _ensure_helper(runner: object, user: str, profile: str | None = None) -> str:
    ENSURE_HELPER_CALLS.append((user, profile))
    raise AssertionError("sidecar must not use the upstream bare mkdir -p deployer")
