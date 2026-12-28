import type { MembershipRow, Origin, RemovalIdentity, Site } from "../../shared/contracts"
import type { AccountKey, PlaylistId, VideoId } from "../../shared/model"
import { failureOf, type ExplicitFailure, type ExplicitOutcome, type Failure } from "../../shared/rules/outcomes"
import { live, PAUSE_MS, type SessionRevision } from "../store/session-memory"
import type { Execution, Mark, Owner } from "./add-flow"
import type { Scope, SessionFacts } from "./session-facts"

export type Entry = { playlist: PlaylistId; video: VideoId; identity: RemovalIdentity }
export type Read = { kind: "rows"; rows: readonly MembershipRow[] } | { kind: "unreadable" } | { kind: "failed"; failure: ExplicitFailure }
type Held = { kind: "held"; failure: ExplicitFailure }

export const holds = (membership: Read, playlist: PlaylistId) => membership.kind === "rows" && membership.rows.some(row => row.id === playlist && row.contains)
export const lacks = (membership: Read, playlist: PlaylistId) => membership.kind === "rows" && membership.rows.some(row => row.id === playlist && row.contains === false)

// Runs `work` after every earlier holder of any of its keys, and lets the next holder of each key start once it settles.
export async function hold<T>(tails: Map<string, Promise<void>>, keys: readonly string[], work: () => Promise<T>): Promise<T> {
  let release = () => {}
  const done = new Promise<void>(resolve => {
    release = resolve
  })
  const prior = [...new Set(keys)].map(key => {
    const before = tails.get(key) ?? Promise.resolve()
    const tail = before.then(() => done)
    tails.set(key, tail)
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
    return before
  })
  try {
    await Promise.all(prior)
    return await work()
  } finally {
    release()
  }
}

// One YouTube job at a time per page lane, each sent only while its execution's pinned revision, its lane and its account's pause allow it.
// A lane that saw an account change, or an account YouTube refused on it, sends nothing more until the page loads again.
export function createRequests(ports: { facts: SessionFacts; now(): number; active(): void; writable(): boolean }) {
  const { facts } = ports
  const lanes = new Map<string, Promise<void>>()
  const tripped = new Set<string>()
  const refused = new Set<string>()
  const authorities = new WeakMap<Execution, SessionRevision>()

  // Pins an execution to the memory its action just read, so a later read never lends it a newer revision.
  function pin(exec: Execution): void {
    const revision = facts.revision()
    if (revision) authorities.set(exec, revision)
  }

  function send<T>(exec: Execution, acct: AccountKey, scope: Scope, request: () => Promise<T>, authorized = () => true): Promise<T | Held> {
    if (!authorities.has(exec)) pin(exec)
    return hold<T | Held>(lanes, [exec.lane], () => {
      ports.active()
      const revision = authorities.get(exec)
      const failure = !authorized() || !facts.current(revision, acct) ? "not-sent" : exec.acct === acct ? blocked(exec, acct, scope) : "account-changed"
      if (failure) return Promise.resolve({ kind: "held", failure: observe(exec, acct, scope, failure) } as const)
      return request()
    })
  }

  function mark(marks: Pick<Owner, "mark">, change: Mark, origin: Origin): void {
    if (ports.writable()) marks.mark(change, origin)
  }

  function observe(exec: Execution, acct: AccountKey, scope: Scope, failure: Failure): ExplicitFailure {
    if (failure === "rate-limited") facts.note(scope, [{ kind: "cooldown", acct, until: ports.now() + PAUSE_MS }], authorities.get(exec))
    if (failure === "account-changed") tripped.add(exec.lane)
    if (failure === "account-refused") refused.add(`${exec.lane} ${acct}`)
    // failureOf never yields membership-unreadable, but its type can't say so.
    return failure === "membership-unreadable" ? "unrecognised" : failure
  }

  function blocked(exec: Execution, acct: AccountKey, scope: Scope): ExplicitFailure | null {
    if (tripped.has(exec.lane)) return "account-changed"
    if (refused.has(`${exec.lane} ${acct}`)) return "account-refused"
    const until = facts.memory(scope).cooldowns.get(acct)
    if (until !== undefined && live(until - PAUSE_MS, PAUSE_MS, ports.now())) return "paused"
    return null
  }

  async function read(exec: Execution, acct: AccountKey, scope: Scope, video: VideoId, fallback?: { playlist: PlaylistId; check(): Promise<Read> }): Promise<Read> {
    const answer = await send(exec, acct, scope, () => exec.run.membership({ job: { kind: "membership", videoId: video }, acct }))
    if (answer.kind === "held") return { kind: "failed", failure: answer.failure }
    if (answer.kind === "fact" && answer.fact !== "unreadable") return { kind: "failed", failure: observe(exec, acct, scope, answer.fact) }
    let membership: Read = { kind: "unreadable" }
    if (answer.kind === "result") {
      if (answer.result.ok) membership = { kind: "rows", rows: answer.result.data }
      else if (answer.result.reason !== "unreadable" && (!fallback || (answer.result.reason !== "unavailable" && answer.result.reason !== "unconfirmed"))) {
        return { kind: "failed", failure: observe(exec, acct, scope, failureOf(answer.result)) }
      }
    }
    if (!fallback || holds(membership, fallback.playlist) || lacks(membership, fallback.playlist)) return membership
    const lookup = await send(exec, acct, scope, fallback.check)
    if (lookup.kind === "held") return { kind: "failed", failure: lookup.failure }
    if (lookup.kind === "failed") return { kind: "failed", failure: observe(exec, acct, scope, lookup.failure) }
    return lookup
  }

  async function addOne(
    exec: Execution,
    site: Site,
    acct: AccountKey,
    scope: Scope,
    playlist: PlaylistId,
    video: VideoId,
    origin: Origin,
    marks: Pick<Owner, "mark">,
    authorized = () => true
  ): Promise<[ExplicitOutcome, Entry | null]> {
    const answer =
      site === "www"
        ? await send(exec, acct, scope, () => exec.run.add({ job: { kind: "add", playlistId: playlist, videoId: video }, acct }), authorized)
        : await send(exec, acct, scope, () => exec.run.save({ job: { kind: "save", playlistId: playlist, videoId: video }, acct }), authorized)
    if (answer.kind === "held") return [{ kind: "failed", failure: answer.failure }, null]
    if (answer.kind === "fact") {
      if (answer.fact === "duplicate") return [{ kind: "already-in" }, null]
      if (answer.fact === "missing" || answer.fact === "full") mark(marks, { acct, playlist, mark: answer.fact }, origin)
      return [{ kind: "failed", failure: observe(exec, acct, scope, answer.fact) }, null]
    }
    if (!answer.result.ok) {
      if (answer.result.reason === "failed" && answer.result.status === "STATUS_VIDEO_ALREADY_IN_PLAYLIST") return [{ kind: "already-in" }, null]
      return [{ kind: "failed", failure: observe(exec, acct, scope, failureOf(answer.result)) }, null]
    }
    facts.note(scope, [{ kind: "recent", tuple: { acct, playlist, video, at: ports.now() } }], authorities.get(exec))
    mark(marks, { acct, playlist, mark: "clear" }, origin)
    const id = answer.result.data.setVideoId
    // Success means a confirmed new addition. Known membership and duplicate facts never reach this branch.
    const identity: RemovalIdentity = id !== null ? { setVideoId: id } : { videoId: video }
    return [{ kind: "added" }, { playlist, video, identity }]
  }

  async function removeOne(exec: Execution, site: Site, acct: AccountKey, scope: Scope, entry: Entry, authorized = () => true): Promise<ExplicitFailure | null> {
    const call = { playlistId: entry.playlist, ...entry.identity }
    const answer =
      site === "www"
        ? await send(exec, acct, scope, () => exec.run.remove({ job: { kind: "remove", ...call }, acct }), authorized)
        : await send(exec, acct, scope, () => exec.run.unsave({ job: { kind: "unsave", ...call }, acct }), authorized)
    if (answer.kind === "held") return answer.failure
    if (answer.kind === "fact") return observe(exec, acct, scope, answer.fact)
    if (!answer.result.ok) return observe(exec, acct, scope, failureOf(answer.result))
    return null
  }

  // A new page load starts its lane fresh.
  function releaseLane(lane: string): void {
    tripped.delete(lane)
    for (const key of refused) if (key.startsWith(`${lane} `)) refused.delete(key)
  }

  return { pin, revision: (exec: Execution) => authorities.get(exec), send, mark, observe, blocked, read, addOne, removeOne, releaseLane }
}
