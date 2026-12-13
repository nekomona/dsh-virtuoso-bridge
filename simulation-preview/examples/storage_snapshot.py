"""Read filesystem headroom on the execution host and retain site quota evidence."""
import argparse
import json
import platform
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path


def snapshot(paths, quota_command):
    disks = []
    for path in paths:
        location = Path(path).resolve(strict=True)
        usage = shutil.disk_usage(location)
        disks.append(dict(path=str(location), device=location.stat().st_dev,
                          free_bytes=usage.free, total_bytes=usage.total))
    quota = {"state": "unknown"}
    if quota_command:
        try:
            result = subprocess.run(quota_command, capture_output=True, text=True, timeout=30)
            quota = dict(state="probe_output" if result.returncode == 0 else "unknown",
                         command=quota_command, returncode=result.returncode,
                         output=result.stdout, error=result.stderr)
        except (OSError, subprocess.TimeoutExpired) as exc:
            quota = dict(state="unknown", command=quota_command, error=str(exc))
    return dict(host=platform.node(), utc=datetime.now(timezone.utc).isoformat(),
                filesystems=disks, quota=quota)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+")
    parser.add_argument("--quota-command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    print(json.dumps(snapshot(args.paths, args.quota_command), ensure_ascii=False, indent=2))

