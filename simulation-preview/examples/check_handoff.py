"""Exercise the example with temporary state, no SSH and no real queue."""
from pathlib import Path
from tempfile import TemporaryDirectory

from handoff import claim, handoff, initialize, recall, record, register, resume
from watcher import RESUME_PROMPT, tick


def check(folder, history_size):
    db = folder / "processing.sqlite"
    batch = "demo"
    initialize(db, batch, "first")
    messages = []
    context = {"status": "1 项异常，需核对日志", "data": "数据在服务器端处理，波形留在远端",
               "resume": "demo/RESUME.md", "history": ["旧批次记录"] * history_size}
    snapshot = {"batch": batch, "events": ["short"], "terminal": False, "context": context}
    tick(db, snapshot, messages.append)
    assert claim(db, "first", ["short"]) == {"short": ""}
    record(db, "first", "short", "checked", done=True)
    assert not messages

    register(db, ["partial"])
    claim(db, "first", ["partial"])
    progress = "checked log" + "\n已处理步骤" * history_size
    record(db, "first", "partial", progress)
    ticket = handoff(db, "first")
    snapshot["events"] += ["partial", "failure"]
    tick(db, snapshot, messages.append)
    try:
        claim(db, "first", ["failure"])
    except ValueError:
        pass
    else:
        raise AssertionError("Outgoing turn reclaimed a waiting batch")
    assert resume(db, batch, ticket, "first", ["failure"]) == {}
    tick(db, snapshot, messages.append)
    assert len(messages) == 1
    header, body = messages[0].split("\n", 1)
    assert header == f"批次 {batch}，交接号 {ticket}"
    assert all(eid in body.splitlines()[0] for eid in ("partial", "failure"))
    assert context["status"] in body and context["data"] in body and context["resume"] in body
    assert body.endswith("恢复后的执行要求\n" + RESUME_PROMPT)
    assert resume(db, batch, ticket, "second", ["short", "partial", "failure"]) == {
        "partial": progress, "failure": ""}
    assert not resume(db, batch, ticket, "late", ["failure"])
    for eid in ("partial", "failure"):
        record(db, "second", eid, "checked", done=True)

    final_ticket = handoff(db, "second")
    assert not resume(db, batch, ticket, "late", ["failure"])
    snapshot.update(events=["final"], terminal=True)
    tick(db, snapshot, messages.append)
    assert len(messages) == 2 and messages[-1].endswith("恢复后的执行要求\n" + RESUME_PROMPT)
    recall(db, batch, final_ticket, "user-directed")
    assert not resume(db, batch, final_ticket, "late", ["final"])
    assert claim(db, "user-directed", ["final"]) == {"final": ""}
    record(db, "user-directed", "final", "checked", done=True)
    assert tick(db, snapshot, messages.append) and len(messages) == 2
    return body


if __name__ == "__main__":
    with TemporaryDirectory() as short, TemporaryDirectory() as long:
        assert check(Path(short), 0) == check(Path(long), 1000)
    print("Handoff scenarios passed")

