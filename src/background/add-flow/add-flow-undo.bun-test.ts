import { describe, expect, test } from "bun:test"
import { sessionAccountCurrent, sessionEditAccount, type SessionEdit, type SessionPort, type SessionRevision } from "../store/session-memory"
import type { AccountKey } from "../../shared/model"
import { accounts, harness, lists, memorySession, ok, shortcut, tabOrigin, videoAt } from "../../../tools/fixtures/add-flow/harness"
import type { UndoHandle } from "./add-flow"

const a = accounts.a,
  b = accounts.b
const playlist = lists.music
const normal = tabOrigin(1),
  incognito = tabOrigin(2, true)
const tab = { url: "https://www.youtube.com/watch?v=x", index: 0, title: "x" }

// memorySession with a revision a case can move, refusing a change captured before it moved, as the store does.
function revisedSession() {
  const base = memorySession()
  let revision: SessionRevision = { reset: 0, accounts: new Map() }
  const changes: SessionEdit["kind"][][] = []
  const port: SessionPort = {
    async read() {
      const read = await base.read()
      return read.kind === "memory" ? { ...read, revision } : read
    },
    async change(change) {
      changes.push(change.edits.map(edit => edit.kind))
      if (!change.edits.every(edit => sessionAccountCurrent(change.revision, revision, sessionEditAccount(edit)))) return { kind: "unavailable", reason: "revision" }
      const written = await base.change(change)
      return written.kind === "committed" ? { ...written, revision } : written
    }
  }
  return {
    port,
    changes,
    reset() {
      revision = { ...revision, reset: revision.reset + 1 }
    },
    remove(acct: AccountKey) {
      revision = { ...revision, accounts: new Map([...revision.accounts, [acct, (revision.accounts.get(acct) ?? 0) + 1]]) }
    }
  }
}

function world(options: { recentAdds?: boolean } = {}) {
  const session = revisedSession()
  const yt = harness({ session: session.port, recentAdds: options.recentAdds ?? false })
  for (const acct of [a, b]) {
    yt.setup(acct, { kind: "shortcut", shortcut }, [{ playlist }])
    yt.setup(acct, { kind: "auto-add" }, [{ playlist }])
  }
  yt.tab(1, a)
  yt.tab(2, a)
  return { session, yt }
}

const handle = (report: { kind: string; undo?: UndoHandle | null }): UndoHandle => {
  if (report.kind !== "report" || !report.undo) throw Error(`Expected an Undo handle, got ${report.kind}`)
  return report.undo
}
const sorted = (changes: readonly (readonly string[])[]) => changes.map(kinds => kinds.join("+")).sort()

describe("reconciling with a newer session revision", () => {
  test("a reset drops every private fact and every Undo the engine holds", async () => {
    const { session, yt } = world()
    const added = handle(await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(1), shortcut }, normal))
    const privateAdd = handle(await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(2), shortcut }, incognito))
    const privateGather = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(3)], auto: false }, incognito))
    await yt.flow.skip({ kind: "skip", acct: a, video: videoAt(4), playlists: "all" }, incognito)
    const again = await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(2), shortcut }, incognito)
    expect(again.kind === "report" && again.outcomes).toEqual({ [playlist]: { kind: "already-in" } })

    session.reset()
    await yt.flow.pause(false)
    const sent = yt.calls.length
    const recent = await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(2), shortcut }, incognito)
    expect(recent.kind === "report" && recent.outcomes).toEqual({ [playlist]: { kind: "already-in" } })
    expect(yt.calls.slice(sent).map(call => call.job.kind)).toEqual(["membership"])
    const auto = await yt.flow.add({ via: "auto-add", site: "www", video: videoAt(4), playlists: [playlist], channel: null }, incognito)
    expect(auto.kind === "report" && auto.outcomes).toEqual({ [playlist]: { kind: "added" } })
    expect(await yt.flow.undo(added, normal)).toEqual({ kind: "expired" })
    expect(await yt.flow.undo(privateAdd, incognito)).toEqual({ kind: "expired" })
    expect(await yt.flow.undo(privateGather, incognito)).toEqual({ kind: "expired" })
  })

  test("removing one account drops its private facts and Undo and keeps the other account's", async () => {
    const { session, yt } = world()
    const own = handle(await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(1), shortcut }, incognito))
    yt.tab(2, b)
    const kept = handle(await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(2), shortcut }, incognito))
    const gathered = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(3)], auto: false }, incognito))
    session.remove(a)
    await yt.flow.pause(false)
    expect(await yt.flow.undo(kept, incognito)).toEqual({ kind: "undone" })
    expect(await yt.flow.undo(gathered, incognito)).toEqual({ kind: "undone" })
    yt.tab(2, a)
    expect(await yt.flow.undo(own, incognito)).toEqual({ kind: "expired" })
  })
})

describe("what each Undo writes to the session", () => {
  test("an add's Undo forgets its entries and drops its Recent adds entry", async () => {
    const { session, yt } = world({ recentAdds: true })
    const added = handle(await yt.flow.add({ via: "shortcut", site: "www", video: videoAt(1), shortcut }, normal))
    const before = session.changes.length
    expect(await yt.flow.undo(added, normal)).toEqual({ kind: "undone" })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["forget", "pause", "recent-add-undone"])
  })

  test("an untick's Undo re-adds and lists no Recent adds change", async () => {
    const { session, yt } = world({ recentAdds: true })
    yt.put(a, lists.later, videoAt(1))
    const removed = await yt.flow.remove({ site: "www", video: videoAt(1), playlist: lists.later, opener: "quick-save", tick: null }, normal)
    if (removed.kind !== "removed" || !removed.undo) throw Error("Expected a removal Undo")
    const before = session.changes.length
    expect(await yt.flow.undo(removed.undo, normal)).toEqual({ kind: "undone" })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["pause", "recent"])
    expect(yt.has(a, lists.later, videoAt(1))).toBe(true)
  })

  test("an automatic add's Undo skips the video before it removes it, and with Recent adds off writes no Recent adds change", async () => {
    const { session, yt } = world()
    const added = handle(await yt.flow.add({ via: "auto-add", site: "www", video: videoAt(1), playlists: [playlist], channel: null }, normal))
    const before = session.changes.length
    expect(await yt.flow.undo(added, normal)).toEqual({ kind: "undone" })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["forget", "pause", "skip"])
  })

  test("a gather's Undo ends its record, forgets its entries and drops its Recent adds entry", async () => {
    const { session, yt } = world({ recentAdds: true })
    const recent = { playlist: { id: lists.later, title: "Later" }, videos: [{ id: videoAt(1), title: "one" }] } as const
    const gathered = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(1), videoAt(2)], auto: false, record: async () => ({ windowId: 7, closed: [tab], recent }) }, normal))
    const before = session.changes.length
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "undone", reopen: { windowId: 7, closed: [tab] } })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["forget", "forget", "gather-left", "pause", "recent-add-undone"])
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "expired" })
  })

  test("a private gather's Undo writes nothing to the session", async () => {
    const { session, yt } = world({ recentAdds: true })
    const gathered = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(1)], auto: false }, incognito))
    const before = session.changes.length
    expect(await yt.flow.undo(gathered, incognito)).toEqual({ kind: "undone" })
    expect(session.changes.slice(before)).toEqual([])
    expect(await yt.flow.undo(gathered, incognito)).toEqual({ kind: "expired" })
  })

  test("a short gather Undo keeps every entry in its record, and a retry removes them and reopens", async () => {
    const { session, yt } = world()
    const closing = [{ tabId: 3, video: videoAt(1), tab }]
    const gathered = handle(
      await yt.flow.batch({ playlist: lists.later, videos: [videoAt(1), videoAt(2)], auto: false, record: async () => ({ windowId: 7, closed: [], recent: null, closing }) }, normal)
    )
    yt.script.removeBatch.push(() => ok<"removeBatch">({ removed: 1 }))
    const failed = await yt.flow.undo(gathered, normal)
    expect(failed).toMatchObject({ kind: "failed", completed: 1, of: 2, failure: "unconfirmed" })
    const before = session.changes.length
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "undone", reopen: { windowId: 7, closed: [], closing } })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["forget", "forget", "gather-left", "pause"])
  })

  test("with Recent adds off, a gather's Undo sends no Recent adds change", async () => {
    const { session, yt } = world()
    const recent = { playlist: { id: lists.later, title: "Later" }, videos: [{ id: videoAt(1), title: "one" }] } as const
    const gathered = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(1)], auto: false, record: async () => ({ windowId: 7, closed: [tab], recent }) }, normal))
    const before = session.changes.length
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "undone", reopen: { windowId: 7, closed: [tab] } })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["forget", "gather-left", "pause"])
  })

  test("a gather listed in Recent adds and cleared from it before its Undo sends no Recent adds change", async () => {
    const { session, yt } = world({ recentAdds: true })
    const recent = { playlist: { id: lists.later, title: "Later" }, videos: [{ id: videoAt(1), title: "one" }] } as const
    const gathered = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(1)], auto: false, record: async () => ({ windowId: 7, closed: [tab], recent }) }, normal))
    const read = await session.port.read()
    if (read.kind !== "memory") throw Error("Expected session memory")
    expect(await session.port.change({ revision: read.revision, now: 0, edits: [{ kind: "recent-adds-clear" }] })).toMatchObject({ kind: "committed" })
    const before = session.changes.length
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "undone", reopen: { windowId: 7, closed: [tab] } })
    await yt.flow.pause(false)
    expect(sorted(session.changes.slice(before))).toEqual(["forget", "gather-left", "pause"])
  })

  test("a gather that added nothing reopens its tabs once", async () => {
    const { session, yt } = world()
    yt.put(a, lists.later, videoAt(1))
    const closing = [{ tabId: 3, video: videoAt(1), tab }]
    const gathered = handle(await yt.flow.batch({ playlist: lists.later, videos: [videoAt(1)], auto: false, record: async () => ({ windowId: 7, closed: [], recent: null, closing }) }, normal))
    const before = session.changes.length
    const sent = yt.calls.length
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "undone", reopen: { windowId: 7, closed: [], closing } })
    expect(session.changes.slice(before)).toEqual([["gather-left"]])
    expect(yt.calls.length).toBe(sent)
    expect(await yt.flow.undo(gathered, normal)).toEqual({ kind: "expired" })
  })
})
