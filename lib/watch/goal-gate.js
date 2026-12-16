// DSH exposes no round veto. Temporarily disarm only an already armed goal;
// never persist a right to resume it across a Host or agent lifecycle.
export class WatchGoalGate {
  constructor({ ctx, store, log }) {
    this.ctx = ctx
    this.log = log
    this.held = new Map()
    this.sessions = new Set()
    const configure = () => {
      const settings = store?.snapshot?.()
      this.enabled = settings?.taskWatcher !== false && settings?.blockGoalWhileWatching !== false
      this.sync(this.sessions)
    }
    configure()
    this.unsubscribe = store?.onChange?.(configure)
  }

  sync(sessions) {
    this.sessions = sessions
    if (!this.enabled && !this.held.size) return
    for (const id of new Set([...sessions, ...this.held.keys()])) this.changed(id)
  }

  forget(id) {
    this.held.delete(id)
  }

  changed(id) {
    const hold = this.enabled && this.sessions.has(id)
    const prior = this.held.get(id)
    if (!hold && !prior) return
    try {
      const goals = this.ctx?.get?.('goals')
      const agent = this.ctx?.get?.('agents')?.get?.(id)
      if (!agent || !goals?.get || !goals.disarm || !goals.resume ||
          this.ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(id)) return this.forget(id)
      const goal = goals.get(agent)
      if (goal?.phase !== 'active' || goal.roundsStarted >= goal.maxGoalRounds) return this.forget(id)
      const { id: goalId, revision } = goal
      if (prior) {
        const owned = prior.agent === agent && prior.ref.id === goalId &&
          prior.ref.revision === revision && goal.activation === 'disarmed'
        if (owned && hold) return
        this.forget(id)
        if (owned) goals.resume(agent, prior.ref)
      }
      if (hold && goal.activation === 'armed') {
        goals.disarm(agent)
        this.held.set(id, { agent, ref: { id: goalId, revision } })
      }
    } catch (error) {
      this.forget(id)
      this.log?.('warn', `could not coordinate watch with goal: ${error.message}`)
    }
  }

  dispose() {
    this.unsubscribe?.()
    this.held.clear()
    this.sessions.clear()
  }
}
