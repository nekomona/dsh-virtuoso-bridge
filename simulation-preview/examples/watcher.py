"""Example watcher over an atomically published local snapshot. Standard library only."""
import argparse
import json
import os
import subprocess
import time
from pathlib import Path

from handoff import register, reserve_brief, delivery_result, transaction


RESUME_PROMPT = "不要持续前台等待仿真。结果处理与已就绪独立工作照常推进；只剩运行等待时，及时确认后台托管及watcher接管后结束当前轮。完成/异常由queue恢复，再继续整体任务目标，不能仅总结批次就停止。"


def tick(db, snapshot, send):
    """One background observation. The adapter provides actionable events only."""
    with transaction(db) as conn:
        batch = conn.execute("SELECT batch FROM run").fetchone()[0]
    if snapshot["batch"] != batch:
        raise ValueError("Snapshot belongs to another batch")
    register(db, snapshot["events"])
    notice = reserve_brief(db)
    if notice:
        context = snapshot["context"]
        lines = [f"批次 {batch}，交接号 {notice['ticket']}",
                 "待领事件 " + "、".join(notice["pending"])]
        if context.get("status"):
            lines.append(context["status"])
        lines.extend([context.get("data", "数据处理位置和波形下载情况待核实"),
                      f"恢复入口 {context.get('resume') or Path(db).resolve()}",
                      "", "恢复后的执行要求", RESUME_PROMPT])
        brief = "\n".join(lines)
        try:
            send(brief)
        except (OSError, subprocess.SubprocessError) as err:
            delivery_result(db, notice["ticket"], {"error": str(err)})
            raise
        delivery_result(db, notice["ticket"], {"queued": True})
    if snapshot["terminal"]:
        with transaction(db) as conn:
            return not conn.execute("SELECT 1 FROM event WHERE state != 'done' LIMIT 1").fetchone()
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("db", type=Path)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--thread", required=True)
    parser.add_argument("--interval", type=float, default=15)
    args = parser.parse_args()

    def send(message):
        subprocess.run(["codex", "queue", "--thread", args.thread, "--message", message],
                       check=True, timeout=60)

    snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
    if tick(args.db, snapshot, send):
        return
    print(f"Watcher ready: pid={os.getpid()} batch={snapshot['batch']}", flush=True)
    while True:
        time.sleep(args.interval)
        if tick(args.db, json.loads(args.snapshot.read_text(encoding="utf-8")), send):
            return


if __name__ == "__main__":
    main()

