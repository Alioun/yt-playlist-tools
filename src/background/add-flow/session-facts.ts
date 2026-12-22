import type { AccountKey, VideoId } from "../../shared/model"
import {
  applySessionEdits,
  emptySessionMemory,
  live,
  PAUSE_MS,
  RECENT_MS,
  sessionAccountCurrent,
  sessionEditAccount,
  type SessionEdit,
  type SessionMemory,
  type SessionPort,
  type SessionRead,
  type SessionRevision,
  type SessionWrite,
  type Skip
} from "../store/session-memory"

export type Scope = "normal" | "private"
export type MemoryReport = { kind: "remembered"; scope: Scope } | { kind: "stopped" } | Exclude<SessionWrite, { kind: "committed" }>
export type MemoryFailure = Exclude<MemoryReport, { kind: "remembered" | "stopped" }>
export type PrivateSkipChange = { readonly acct: AccountKey; readonly scope: "private" }
// Why a read left the engine without fresh session memory.
export type Unloaded = Exclude<SessionWrite, { kind: "committed" | "failed" }>

// What the engine's lifetime lends to its session facts.
export type Life = {
  halted(): boolean
  // Throws `stop()`'s error once the engine ended or lost write authority.
  active(): void
  // Ends the engine and throws.
  stop(): never
  // Holds a write no report waits for, so quiesce drains it.
  join(work: Promise<unknown>): void
}

export type SessionFacts = {
  // Normal memory is the store's last confirmed memory with this engine's unconfirmed writes over it. Private memory exists only here.
  memory(scope: Scope): SessionMemory
  // The revision of the last confirmed memory. Undefined until the first read.
  revision(): SessionRevision | undefined
  // Whether something captured at `captured` still speaks for `acct`. False with no capture or no confirmed memory.
  current(captured: SessionRevision | undefined, acct: AccountKey | null): boolean
  // Reads fresh memory. A disposed or consent-held store ends the engine.
  load(): Promise<Unloaded | null>
  remember(scope: Scope, edits: readonly [SessionEdit, ...SessionEdit[]], revision?: SessionRevision): Promise<MemoryReport>
  // For memory a report does not depend on.
  note(scope: Scope, edits: readonly [SessionEdit, ...SessionEdit[]], revision?: SessionRevision): void
  // Waits for every note, then names the failed writes still held for `acct`. A private action has none to name.
  failures(scope: Scope, acct: AccountKey | null): Promise<readonly MemoryFailure[]>
  privateSkips(acct: AccountKey): readonly (readonly [VideoId, Skip])[]
  subscribePrivateSkips(changed: (event: PrivateSkipChange) => void, revoked?: () => void): () => void
  // Drops private memory and every unconfirmed write, and revokes private skip listeners.
  clear(): void
}

type Pending = { readonly revision: SessionRevision; readonly at: number; edits: readonly SessionEdit[]; failure: MemoryFailure | null }

const byVideo = ([a]: readonly [VideoId, unknown], [b]: readonly [VideoId, unknown]) => (a < b ? -1 : a > b ? 1 : 0)

const factKey = (edit: SessionEdit): string | null =>
  edit.kind === "recent"
    ? `${edit.tuple.acct} ${edit.tuple.playlist} ${edit.tuple.video}`
    : edit.kind === "forget"
      ? `${edit.acct} ${edit.playlist} ${edit.video}`
      : edit.kind === "cooldown"
        ? `cooldown ${edit.acct}`
        : null

// Private memory after a newer revision: empty after a reset, otherwise without the accounts the revision no longer holds.
function reconcilePrivate(memory: SessionMemory, reset: boolean, current: (acct: AccountKey) => boolean): SessionMemory {
  if (reset) return emptySessionMemory
  return {
    ...memory,
    recent: memory.recent.filter(row => current(row.acct)),
    cooldowns: new Map([...memory.cooldowns].filter(([acct]) => current(acct))),
    skips: new Map([...memory.skips].filter(([acct]) => current(acct))),
    shown: { global: memory.shown.global, accounts: new Map([...memory.shown.accounts].filter(([acct]) => current(acct))) },
    gathers: memory.gathers.filter(record => current(record.acct)),
    gather: {
      ...memory.gather,
      last: memory.gather.last.filter(record => record.kind === "sent" || current(record.record.acct)),
      review: memory.gather.review.filter(row => current(row.acct)),
      refused: new Map([...memory.gather.refused].filter(([acct]) => current(acct)))
    }
  }
}

// `reconciled` hears which accounts a newer revision still holds, so the engine can drop what it keeps for the others.
export function createSessionFacts(ports: { session: SessionPort; now(): number; life: Life; reconciled(current: (acct: AccountKey) => boolean): void }): SessionFacts {
  const { life } = ports
  // Rejected facts remain local evidence, never confirmed session progress. Private memory never leaves these variables.
  let normal: { memory: SessionMemory; revision: SessionRevision; sequence: number } | null = null
  const pending = new Set<Pending>()
  const notes = new Set<Promise<void>>()
  let privateMemory = emptySessionMemory
  const privateSkipListeners = new Set<(event: PrivateSkipChange) => void>()
  const privateSkipRevocations = new Set<() => void>()

  function memory(scope: Scope): SessionMemory {
    if (scope === "private") return privateMemory
    pruneFacts()
    let current = normal?.memory ?? emptySessionMemory
    for (const { edits } of pending) {
      const [first, ...rest] = edits
      if (first) current = applySessionEdits(current, [first, ...rest], ports.now())
    }
    return current
  }

  function pruneFacts(): void {
    const now = ports.now()
    for (const entry of pending) {
      if (entry.failure)
        entry.edits = entry.edits.filter(edit =>
          edit.kind === "recent"
            ? live(edit.tuple.at, RECENT_MS, now)
            : edit.kind === "cooldown"
              ? live(edit.until - PAUSE_MS, PAUSE_MS, now)
              : edit.kind === "forget" && live(entry.at, RECENT_MS, now)
        )
      if (!entry.edits.length) pending.delete(entry)
    }
  }

  function adopt(view: Extract<SessionRead, { kind: "memory" }> | Extract<SessionWrite, { kind: "committed" }>): void {
    if (normal && view.sequence <= normal.sequence) return
    if (normal) {
      const before = normal.revision
      const current = (acct: AccountKey) => sessionAccountCurrent(before, view.revision, acct)
      ports.reconciled(current)
      privateMemory = reconcilePrivate(privateMemory, before.reset !== view.revision.reset, current)
      for (const entry of pending) {
        entry.edits = entry.edits.filter(edit => sessionAccountCurrent(entry.revision, view.revision, sessionEditAccount(edit)))
        if (!entry.edits.length) pending.delete(entry)
      }
    }
    normal = { memory: view.memory, revision: view.revision, sequence: view.sequence }
    pruneFacts()
  }

  async function load(): Promise<Unloaded | null> {
    let read: SessionRead
    try {
      read = await ports.session.read()
    } catch (error) {
      return { kind: "unconfirmed", cause: { kind: "read-failed", error } }
    }
    if (read.kind === "memory") {
      adopt(read)
      return null
    }
    if (read.reason === "disposed" || read.reason === "consent-held") life.stop()
    return read
  }

  function publishPrivateSkips(before: SessionMemory["skips"], edits: readonly SessionEdit[]): void {
    const accounts = new Set(edits.flatMap(edit => (edit.kind === "skip" || edit.kind === "unskip" ? [edit.acct] : [])))
    const value = (rows: ReadonlyMap<VideoId, Skip> | undefined) => JSON.stringify([...(rows ?? [])].sort(byVideo))
    for (const acct of accounts)
      if (value(before.get(acct)) !== value(privateMemory.skips.get(acct))) {
        for (const listener of [...privateSkipListeners])
          if (privateSkipListeners.has(listener)) {
            try {
              listener({ acct, scope: "private" })
            } catch {}
          }
      }
  }

  async function remember(scope: Scope, edits: readonly [SessionEdit, ...SessionEdit[]], revision = normal?.revision): Promise<MemoryReport> {
    const now = ports.now()
    if (!normal || !revision) return { kind: "unavailable", reason: "stale" }
    const current = normal.revision
    if (!edits.every(edit => sessionAccountCurrent(revision, current, sessionEditAccount(edit)))) return { kind: "unavailable", reason: "revision" }
    if (scope === "private") {
      if (life.halted()) return { kind: "stopped" }
      const changesSkips = edits.some(edit => edit.kind === "skip" || edit.kind === "unskip")
      // Confirmed request facts must be visible to queued work before the fresh read finishes.
      if (!changesSkips) privateMemory = applySessionEdits(privateMemory, edits, now)
      const unloaded = await load()
      if (unloaded) return unloaded
      life.active()
      const observed = normal.revision
      if (!edits.every(edit => sessionAccountCurrent(revision, observed, sessionEditAccount(edit)))) return { kind: "unavailable", reason: "revision" }
      if (!changesSkips) return { kind: "remembered", scope }
      const before = privateMemory.skips
      privateMemory = applySessionEdits(privateMemory, edits, ports.now())
      publishPrivateSkips(before, edits)
      return { kind: "remembered", scope }
    }
    // Confirmed facts from requests still draining are kept. The owner refuses them itself once withdrawal or disposal stops it.
    const keys = new Set(edits.map(factKey).filter((key): key is string => key !== null))
    for (const entry of pending)
      entry.edits = entry.edits.filter(edit => {
        const key = factKey(edit)
        return key === null || !keys.has(key)
      })
    const entry: Pending = { revision, at: now, edits, failure: null }
    pending.add(entry)
    let result: SessionWrite
    try {
      result = await ports.session.change({ revision, now, edits })
      if (result.kind === "committed") {
        adopt(result)
        pending.delete(entry)
        return { kind: "remembered", scope }
      }
    } catch (error) {
      result = { kind: "unconfirmed", cause: { kind: "read-failed", error } }
    }
    entry.failure = result
    entry.edits = entry.edits.filter(edit => factKey(edit) !== null)
    pruneFacts()
    if (result.kind === "unavailable" && result.reason === "revision") await load()
    return result
  }

  function note(scope: Scope, edits: readonly [SessionEdit, ...SessionEdit[]], revision?: SessionRevision): void {
    const write = remember(scope, edits, revision).then(() => {})
    notes.add(write)
    life.join(write)
    const forget = () => {
      notes.delete(write)
    }
    void write.then(forget, forget)
  }

  async function failures(scope: Scope, acct: AccountKey | null): Promise<readonly MemoryFailure[]> {
    await Promise.all([...notes])
    pruneFacts()
    return scope === "normal" ? [...pending].flatMap(entry => (entry.failure && entry.edits.some(edit => sessionEditAccount(edit) === acct) ? [entry.failure] : [])) : []
  }

  function clear(): void {
    privateSkipListeners.clear()
    const stops = [...privateSkipRevocations]
    privateSkipRevocations.clear()
    for (const stop of stops) {
      try {
        stop()
      } catch {}
    }
    privateMemory = emptySessionMemory
    pending.clear()
  }

  return {
    memory,
    revision: () => normal?.revision,
    current: (captured, acct) => !!captured && !!normal && sessionAccountCurrent(captured, normal.revision, acct),
    load,
    remember,
    note,
    failures,
    privateSkips: acct => [...(privateMemory.skips.get(acct) ?? [])].sort(byVideo).map(([video, skip]): readonly [VideoId, Skip] => [video, skip === "all" ? "all" : [...skip]]),
    subscribePrivateSkips(changed, revoked = () => {}) {
      if (life.halted()) {
        try {
          revoked()
        } catch {}
        return () => {}
      }
      const registered = (event: PrivateSkipChange) => changed(event)
      const stop = () => revoked()
      privateSkipListeners.add(registered)
      privateSkipRevocations.add(stop)
      return () => {
        privateSkipListeners.delete(registered)
        privateSkipRevocations.delete(stop)
      }
    },
    clear
  }
}
