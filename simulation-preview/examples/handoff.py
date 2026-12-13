"""Optional local handoff ledger. Use one SQLite database per approved batch."""
import json
import sqlite3
from contextlib import contextmanager
from uuid import uuid4


@contextmanager
def transaction(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            yield db
    finally:
        db.close()


def initialize(path, batch, turn):
    """Call once in a new batch directory. turn identifies this turn, not the chat."""
    with transaction(path) as db:
        db.execute("""CREATE TABLE run (batch TEXT PRIMARY KEY, turn TEXT, mode TEXT,
                      ticket TEXT, delivery TEXT)""")
        db.execute("INSERT INTO run VALUES (?, ?, 'active', NULL, NULL)", (batch, turn))
        db.execute("""CREATE TABLE event (id TEXT PRIMARY KEY, state TEXT, progress TEXT,
                      ticket TEXT)""")


def register(path, ids):
    with transaction(path) as db:
        db.executemany("INSERT OR IGNORE INTO event VALUES (?, 'pending', '', NULL)",
                       ((eid,) for eid in ids))


def require_active(db, turn):
    run = db.execute("SELECT * FROM run").fetchone()
    if run["mode"] != "active" or run["turn"] != turn:
        raise ValueError("This turn has no processing ownership")


def claim(path, turn, ids):
    with transaction(path) as db:
        require_active(db, turn)
        return take_pending(db, ids)


def take_pending(db, ids):
    taken = {}
    for eid in ids:
        changed = db.execute("UPDATE event SET state='processing' WHERE id=? AND state='pending'", (eid,))
        if changed.rowcount:
            taken[eid] = db.execute("SELECT progress FROM event WHERE id=?", (eid,)).fetchone()[0]
    return taken


def record(path, turn, eid, progress, *, done=False):
    with transaction(path) as db:
        require_active(db, turn)
        updated = db.execute("UPDATE event SET state=?, progress=? WHERE id=? AND state='processing'",
                             ("done" if done else "processing", progress, eid))
        if not updated.rowcount:
            raise ValueError("Claim the event before recording progress")


def handoff(path, turn):
    """Final batch action of the outgoing turn. Watcher must already be ready."""
    ticket = uuid4().hex
    with transaction(path) as db:
        require_active(db, turn)
        db.execute("UPDATE event SET state='pending' WHERE state='processing'")
        db.execute("UPDATE run SET mode='waiting', ticket=?, delivery=NULL", (ticket,))
    return ticket


def reserve_brief(path):
    """Reserve one notification per handoff before performing external I/O."""
    with transaction(path) as db:
        run = db.execute("SELECT * FROM run").fetchone()
        if run["mode"] != "waiting":
            return None
        pending = dict(db.execute("SELECT id, progress FROM event WHERE state='pending'"))
        if not pending:
            return None
        db.execute("UPDATE event SET ticket=? WHERE state='pending'", (run["ticket"],))
        db.execute("UPDATE run SET mode='dispatching'")
        return dict(batch=run["batch"], ticket=run["ticket"], pending=pending)


def delivery_result(path, ticket, outcome):
    with transaction(path) as db:
        # A fast recipient may already have resumed. Never restore waiting mode here.
        db.execute("UPDATE run SET delivery=? WHERE ticket=?", (json.dumps(outcome), ticket))


def resume(path, batch, ticket, new_turn, ids):
    """Only a fresh turn may consume a matching brief. Stale input changes nothing."""
    with transaction(path) as db:
        run = db.execute("SELECT * FROM run").fetchone()
        if (run["mode"] != "dispatching" or run["batch"] != batch
                or run["ticket"] != ticket or run["turn"] == new_turn):
            return {}
        eligible = {r[0] for r in db.execute("SELECT id FROM event WHERE ticket=?", (ticket,))}
        taken = take_pending(db, (eid for eid in ids if eid in eligible))
        if taken:
            db.execute("UPDATE run SET turn=?, mode='active' ", (new_turn,))
        return taken


def recall(path, batch, ticket, new_turn):
    """Explicit early takeover by a later turn. Requires independent user direction."""
    with transaction(path) as db:
        changed = db.execute("""UPDATE run SET mode='active', turn=?, ticket=NULL
            WHERE batch=? AND ticket=? AND turn<>? AND mode IN ('waiting','dispatching')""",
                             (new_turn, batch, ticket, new_turn))
        if not changed.rowcount:
            raise ValueError("No matching handoff to recall")

