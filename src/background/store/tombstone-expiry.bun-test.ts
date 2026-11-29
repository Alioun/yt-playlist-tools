import { expect, test } from "bun:test"
import { createLocalFilterWriter, type SyncAutomaticResult } from "./local-filter-writer"
import { encodeSyncDocument, projectSyncWrite } from "./sync-codec"
import { planSupersededChunkCleanup } from "./tombstone-expiry"
import type { AccountRemovalHost, RemovalLocalKey } from "./account-removal-execution"
import type { RemovalSessionKey } from "./account-removal-session"
import { removalFixture } from "../../../tools/fixtures/account-removal-execution/run"
import { documentKey, isAccountKey, isChannelId, isPlaylistId, parseDocumentKey, type ChannelId } from "../../shared/model"
import { isJsonValue, type JsonObject, type JsonValue } from "../../shared/contracts/json"

const DAY = 24 * 60 * 60 * 1000,
  LIFETIME = 30 * DAY,
  removedAt = 60 * DAY
const acct = "AAAAAAAAAAAAAAAA",
  other = "BBBBBBBBBBBBBBBB"
if (!isAccountKey(acct) || !isAccountKey(other)) throw Error("Expected canonical synthetic accounts")
const setupName = `doc:setup:${acct}`
const filterNames = ["selected", "kept", "orphan", "off", "empty", "deleted"].map(name => `doc:filter:${acct}:PL_${name}`)
const accountNames = [setupName, ...filterNames]
const chunkedName = `doc:filter:${acct}:PL_kept`
const retainedChunk = `s:filter:${acct}:PL_selected@old.0`

type State = { local: JsonObject; session: JsonObject; sync: JsonObject }
type Fault = { readonly at: number; readonly when: "before" | "after" }
type Mutation = { readonly kind: string; readonly mono: number }

function json(value: unknown): JsonObject {
  if (!isJsonValue(value) || value === null || typeof value !== "object" || Array.isArray(value)) throw Error("Expected JSON object")
  return value
}
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}
const base = (name: string) => `s:${name.slice(4)}`
function pushed(local: JsonObject) {
  return json(json(local.sync).pushed)
}

function tombstone(name: string, at = removedAt, extension?: string): JsonObject {
  return { v: 1, gen: `removed-${name.split(":").at(-1)}`, at, by: "remover", deleted: true, ...(extension === undefined ? {} : { extension }) }
}
function place(state: State, name: string, document: JsonObject) {
  const key = parseDocumentKey(name)
  if (!key) throw Error("Expected a document name")
  const encoded = encodeSyncDocument({ key, document })
  if (encoded.kind !== "encoded") throw Error("Expected an encodable document")
  for (const item of encoded.encoded.items) state.sync[item.key] = item.value
  state.local[name] = copy(document)
  pushed(state.local)[name] = String(document.gen)
}

// The account was removed with sync on at removedAt, and every browser has acknowledged its tombstones.
function removedSeed(change?: (state: State) => void): State {
  const state: State = removalFixture(true)
  for (const name of ["doc:settings", `doc:setup:${other}`]) place(state, name, json(state.local[name]))
  for (const name of accountNames) place(state, name, tombstone(name, removedAt, name === chunkedName ? "x".repeat(9000) : undefined))
  state.local.lastAccount = null
  delete state.local[`cache:${acct}`]
  for (let shard = 0; shard < 16; shard++) delete state.local[`progress:${acct}:${shard}`]
  change?.(state)
  return state
}
function expired(seed: State, names: readonly string[] = accountNames): Omit<State, "session"> {
  const state = copy(seed)
  for (const name of names) {
    delete state.local[name]
    delete pushed(state.local)[name]
    for (const key of Object.keys(state.sync)) if (key === base(name) || key.startsWith(`${base(name)}@${String(json(seed.local[name]).gen)}.`)) delete state.sync[key]
  }
  return { local: state.local, sync: state.sync }
}

function createWorld(wall: number, sync: JsonObject) {
  let mono = 1000,
    changed = false
  const offset = wall - mono,
    timers: { at: number; run: () => void; cancelled: boolean }[] = [],
    browsers: ReturnType<typeof join>[] = []
  const world = {
    sync: copy(sync),
    mono: () => mono,
    wall: () => offset + mono,
    browsers,
    tick(milliseconds: number) {
      mono += milliseconds
    },
    changed() {
      changed = true
    },
    join(name: string, seed: State) {
      const browser = join(name, seed)
      browsers.push(browser)
      return browser
    },
    // Drains every owner's lane and delivers sync changes to every browser, running due timers only when asked.
    async settle(runTimers = true) {
      for (let step = 0; step < 500; step++) {
        for (const browser of browsers) await browser.drain()
        if (changed) {
          changed = false
          for (const browser of browsers) browser.fire()
          continue
        }
        if (!runTimers) return
        const due = timers.filter(timer => !timer.cancelled).sort((left, right) => left.at - right.at)[0]
        if (!due) return
        due.cancelled = true
        mono = Math.max(mono, due.at)
        due.run()
      }
      throw Error("The browsers never settled")
    }
  }
  function join(name: string, seed: State) {
    const state = { local: copy(seed.local), session: copy(seed.session) }
    const listeners = new Set<() => void>(),
      owners: ReturnType<typeof createLocalFilterWriter>[] = []
    const io: string[] = [],
      mutations: Mutation[] = [],
      results: SyncAutomaticResult[] = []
    let ordinal = 0,
      dead = false,
      fault: Fault | undefined,
      generation = 0
    async function port<T>(kind: string, read: () => T, apply?: () => void): Promise<T> {
      const n = ++ordinal,
        hit = fault?.at === n ? fault : undefined
      io.push(kind)
      if (dead || hit?.when === "before") {
        dead = true
        throw Error("Synthetic interruption")
      }
      if (apply) {
        apply()
        mutations.push({ kind, mono })
      }
      const result = read()
      if (hit?.when === "after") {
        dead = true
        throw Error("Synthetic interruption")
      }
      return result
    }
    function syncChanged() {
      changed = true
    }
    const removal: AccountRemovalHost = {
      kind: "fixture",
      removeLocal(keys: readonly RemovalLocalKey[]) {
        const names = keys.map(key => {
          if (key.kind !== "document") throw Error("Expiry removes documents only")
          return documentKey(key.key)
        })
        return port(
          `local.remove:${[...names].sort().join(",")}`,
          () => {},
          () => {
            for (const key of names) delete state.local[key]
          }
        )
      },
      session: {
        get: () => port("session.get", () => copy(state.session)),
        set: items =>
          port(
            "session.set",
            () => {},
            () => {
              state.session = { ...state.session, ...copy(items) }
            }
          ),
        remove: (keys: readonly RemovalSessionKey[]) =>
          port(
            "session.remove",
            () => {},
            () => {
              for (const key of keys) delete state.session[`${key.kind}:${key.acct}`]
            }
          )
      }
    }
    const deps = {
      removal,
      claim: { kind: "unavailable" as const },
      local: {
        get: (keys: readonly string[] | null) =>
          port("local.get", () => copy(keys === null ? state.local : Object.fromEntries(keys.filter(key => Object.hasOwn(state.local, key)).map(key => [key, state.local[key]!])))),
        set: (items: Readonly<Record<string, JsonValue>>) =>
          port(
            `local.set:${Object.keys(items).sort().join(",")}`,
            () => {},
            () => {
              Object.assign(state.local, copy(items))
            }
          )
      },
      sync: {
        get: () => port("sync.get", () => copy(world.sync)),
        set: (items: Readonly<Record<string, JsonValue>>) =>
          port(
            `sync.set:${Object.keys(items).sort().join(",")}`,
            () => {},
            () => {
              Object.assign(world.sync, copy(items))
              syncChanged()
            }
          ),
        remove: (keys: readonly string[]) =>
          port(
            `sync.remove:${[...keys].sort().join(",")}`,
            () => {},
            () => {
              for (const key of keys) delete world.sync[key]
              syncChanged()
            }
          ),
        subscribe(listener: () => void) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        }
      },
      syncClock: {
        now: () => mono,
        wallNow: () => offset + mono,
        after(milliseconds: number, run: () => void) {
          const timer = { at: mono + milliseconds, run, cancelled: false }
          timers.push(timer)
          return () => {
            timer.cancelled = true
          }
        }
      },
      now: () => offset + mono,
      generation: () => `${name}-${++generation}`,
      onSyncResult(result: SyncAutomaticResult) {
        results.push(result)
      }
    }
    return {
      io,
      mutations,
      results,
      state: () => ({ local: copy(state.local), session: copy(state.session) }),
      fault(value?: Fault) {
        fault = value
        dead = false
      },
      owner() {
        const owner = createLocalFilterWriter(deps)
        owners.push(owner)
        return owner
      },
      fire() {
        for (const listener of [...listeners]) listener()
      },
      async drain() {
        for (const owner of owners) await owner.read("settings").catch(() => {})
      }
    }
  }
  return world
}

const removedNames = (mutation: Mutation) => mutation.kind.slice(mutation.kind.indexOf(":") + 1).split(",")

test("a removed account's tombstones stay until 30 days after the Setup's edit time and then expire", async () => {
  const seed = removedSeed(),
    world = createWorld(removedAt + LIFETIME - 1, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    await world.settle()
    expect(here.state().local).toEqual(seed.local)
    expect(world.sync).toEqual(seed.sync)
    world.tick(1)
    world.changed()
    await world.settle()
    const after = expired(seed)
    expect(here.state().local).toEqual(after.local)
    expect(world.sync).toEqual(after.sync)
    expect(world.sync[retainedChunk]).toBe("retained chunk")
    expect(here.io.filter(kind => kind.startsWith("sync.set"))).toEqual([])
    expect(await owner.readSetup(acct)).toEqual({ kind: "value", view: { kind: "none", acct } })
  } finally {
    await owner.dispose()
  }
})

test("the local copies and their pushed entries go in one turn and the synced copies in a later paced opportunity of their own", async () => {
  const seed = removedSeed(),
    world = createWorld(removedAt + LIFETIME, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  const started = world.mono()
  try {
    await owner.startSync()
    await world.settle()
    const [remove, history, cleanup, ...rest] = here.mutations
    expect(rest).toEqual([])
    expect(remove?.kind.startsWith("local.remove:") && removedNames(remove).sort()).toEqual([...accountNames].sort())
    expect(history?.kind).toBe("local.set:sync")
    expect(cleanup?.kind.startsWith("sync.remove:") && removedNames(cleanup).sort()).toEqual(
      Object.keys(seed.sync)
        .filter(key => !Object.hasOwn(expired(seed).sync, key))
        .sort()
    )
    expect(cleanup!.mono).toBeGreaterThanOrEqual(started + 5000)
    expect(here.state().local).toEqual(expired(seed).local)
  } finally {
    await owner.dispose()
  }
})

test("a push waiting at expiry goes first and the cleanup takes a later opportunity", async () => {
  const seed = removedSeed(state => {
    state.local["doc:settings"] = { ...json(state.local["doc:settings"]), gen: "settings-edited", at: removedAt + LIFETIME - 10 }
  })
  const world = createWorld(removedAt + LIFETIME, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    await world.settle()
    const synced = here.mutations.filter(mutation => mutation.kind.startsWith("sync."))
    expect(synced.map(mutation => mutation.kind.split(":")[0])).toEqual(["sync.set", "sync.remove"])
    expect(synced[1]!.mono - synced[0]!.mono).toBeGreaterThanOrEqual(5000)
    expect(world.sync["s:settings"]).toEqual(seed.local["doc:settings"]!)
    expect(pushed(here.state().local)["doc:settings"]).toBe("settings-edited")
    const after = expired(seed)
    for (const name of accountNames) expect(Object.hasOwn(here.state().local, name)).toBe(false)
    expect(
      Object.keys(world.sync)
        .filter(key => key !== "s:settings")
        .sort()
    ).toEqual(
      Object.keys(after.sync)
        .filter(key => key !== "s:settings")
        .sort()
    )
  } finally {
    await owner.dispose()
  }
})

test("a restart at any point of the expiry converges on a fresh owner", async () => {
  const seed = removedSeed(),
    after = expired(seed)
  const control = createWorld(removedAt + LIFETIME, seed.sync),
    probe = control.join("probe", seed),
    measured = probe.owner()
  await measured.startSync()
  await control.settle()
  await measured.dispose()
  expect(probe.state().local).toEqual(after.local)
  const total = probe.io.length
  for (let at = 1; at <= total; at++)
    for (const when of ["before", "after"] as const) {
      const world = createWorld(removedAt + LIFETIME, seed.sync),
        here = world.join("here", seed)
      here.fault({ at, when })
      const interrupted = here.owner()
      await interrupted.startSync().catch(() => {})
      await world.settle().catch(() => {})
      await interrupted.dispose().catch(() => {})
      here.fault(undefined)
      const restarted = here.owner()
      try {
        await restarted.startSync()
        await world.settle()
        expect({ at, when, local: here.state().local, sync: world.sync }).toEqual({ at, when, local: after.local, sync: after.sync })
      } finally {
        await restarted.dispose()
      }
    }
}, 120_000)

test.each(["together", "one after the other", "between the other's turns"] as const)("two browsers expiring the same tombstones %s converge", async order => {
  const seed = removedSeed(),
    after = expired(seed)
  const world = createWorld(removedAt + LIFETIME, seed.sync),
    first = world.join("first", seed),
    second = world.join("second", { ...seed, local: { ...seed.local, device: { ...json(seed.local.device), id: "second" } } })
  const one = first.owner(),
    two = second.owner()
  try {
    if (order === "together") {
      await Promise.all([one.startSync(), two.startSync()])
      await world.settle()
    }
    if (order === "one after the other") {
      await one.startSync()
      await world.settle()
      await two.startSync()
      await world.settle()
    }
    if (order === "between the other's turns") {
      await one.startSync()
      await world.settle(false)
      expect(first.mutations.map(mutation => mutation.kind.split(":")[0])).toEqual(["local.remove", "local.set"])
      await two.startSync()
      await world.settle()
    }
    expect(first.state().local).toEqual(after.local)
    expect(second.state().local).toEqual({ ...after.local, device: { ...json(after.local.device), id: "second" } })
    expect(world.sync).toEqual(after.sync)
    expect([...first.mutations, ...second.mutations].filter(mutation => mutation.kind.startsWith("sync.set"))).toEqual([])
  } finally {
    await one.dispose()
    await two.dispose()
  }
})

test("Filter tombstones expire with their Setup's and never on their own edit time", async () => {
  const otherFilter = `doc:filter:${other}:PL_gone`
  const seed = removedSeed(state => {
    place(state, `doc:filter:${acct}:PL_orphan`, tombstone(`doc:filter:${acct}:PL_orphan`, removedAt - 40 * DAY))
    place(state, `doc:filter:${acct}:PL_off`, tombstone(`doc:filter:${acct}:PL_off`, removedAt + 20 * DAY))
    place(state, otherFilter, tombstone(otherFilter, removedAt - 40 * DAY))
  })
  const world = createWorld(removedAt + LIFETIME - 1, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    await world.settle()
    expect(here.state().local).toEqual(seed.local)
    expect(world.sync).toEqual(seed.sync)
    world.tick(1)
    world.changed()
    await world.settle()
    const after = expired(seed)
    expect(here.state().local).toEqual(after.local)
    expect(world.sync).toEqual(after.sync)
    expect(here.state().local[otherFilter]).toEqual(seed.local[otherFilter]!)
    expect(world.sync[base(otherFilter)]).toEqual(seed.local[otherFilter]!)
  } finally {
    await owner.dispose()
  }
})

test("with sync off nothing expires and sync is never touched", async () => {
  const seed = removedSeed(state => {
    json(state.local.device).syncOn = false
    json(state.local.sync).status = "off"
  })
  const world = createWorld(removedAt + 10 * LIFETIME, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    world.changed()
    await world.settle()
    expect(here.state().local).toEqual(seed.local)
    expect(world.sync).toEqual(seed.sync)
    expect(here.io.filter(kind => kind.startsWith("sync."))).toEqual([])
  } finally {
    await owner.dispose()
  }
})

test("a newer live Setup and Filter that arrive at expiry replace the local tombstones as ordinary live records", async () => {
  const live = { v: 1, gen: "recreated", at: removedAt + LIFETIME - 10, by: "elsewhere", data: { gather: "PL_again" } }
  const liveFilter = { v: 1, gen: "recreated-filter", at: removedAt + LIFETIME - 10, by: "elsewhere", data: { mode: "allow", on: true, channels: [] } }
  const selected = `doc:filter:${acct}:PL_selected`
  const seed = removedSeed()
  const world = createWorld(removedAt + LIFETIME, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  world.sync[base(setupName)] = live
  world.sync[base(selected)] = liveFilter
  try {
    await owner.startSync()
    await world.settle()
    const local = here.state().local
    expect(local[setupName]).toEqual(live)
    expect(local[selected]).toEqual(liveFilter)
    expect(pushed(local)[setupName]).toBe("recreated")
    expect(pushed(local)[selected]).toBe("recreated-filter")
    for (const name of filterNames.filter(name => name !== selected)) expect(local[name]).toEqual(seed.local[name]!)
    expect(here.mutations.filter(mutation => mutation.kind.startsWith("local.remove") || mutation.kind.startsWith("sync."))).toEqual([])
    expect(world.sync[base(setupName)]).toEqual(live)
  } finally {
    await owner.dispose()
  }
})

test("a newer live Setup written between the two turns survives the cleanup", async () => {
  const live = { v: 1, gen: "recreated", at: removedAt + LIFETIME + 1, by: "elsewhere", data: { gather: "PL_again" } }
  const seed = removedSeed()
  const world = createWorld(removedAt + LIFETIME, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    await world.settle(false)
    for (const name of accountNames) expect(Object.hasOwn(here.state().local, name)).toBe(false)
    world.sync[base(setupName)] = live
    world.changed()
    world.tick(10_000)
    await world.settle()
    expect(world.sync[base(setupName)]).toEqual(live)
    expect(here.mutations.filter(mutation => mutation.kind.startsWith("sync."))).toEqual([])
  } finally {
    await owner.dispose()
  }
})

// ADR 0015: a large document's superseded chunks go once nothing can still need them.
const ui = { kind: "ui", windowId: 1, incognito: false } as const
const selected = `doc:filter:${acct}:PL_selected`,
  kept = `doc:filter:${acct}:PL_kept`
const selectedPlaylist = "PL_selected"
if (!isPlaylistId(selectedPlaylist)) throw Error("Expected a canonical synthetic playlist")

function channel(index: number): [ChannelId, string, string] {
  const id = `UC${String(index).padStart(22, "0")}`
  if (!isChannelId(id)) throw Error("Expected a canonical synthetic channel")
  return [id, `Channel ${index} ${"x".repeat(80)}`, `@channel${index}`]
}
function filter(gen: string, at: number, channels: number): JsonObject {
  return { v: 1, gen, at, by: "writer", data: { mode: "allow", on: true, channels: Array.from({ length: channels }, (_, index) => channel(index)) } }
}
function encoded(name: string, document: JsonObject): JsonObject {
  const key = parseDocumentKey(name),
    result = key && encodeSyncDocument({ key, document })
  if (result?.kind !== "encoded") throw Error("Expected an encodable document")
  return Object.fromEntries(result.encoded.items.map(item => [item.key, item.value]))
}
function chunks(name: string, document: JsonObject): JsonObject {
  const items = encoded(name, document)
  delete items[base(name)]
  if (Object.keys(items).length < 2) throw Error("Expected a chunked document")
  return items
}
function without(sync: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(sync).filter(([key]) => !keys.includes(key)))
}
const generations = (sync: JsonObject, name: string) =>
  [...new Set(Object.keys(sync).flatMap(key => (key.startsWith(`${base(name)}@`) ? [key.slice(base(name).length + 1, key.lastIndexOf("."))] : [])))].sort()

// A browser holding live documents, every one acknowledged, so a pass has nothing to push.
function liveSeed(change?: (state: State) => void): State {
  const state: State = removalFixture(true)
  for (const name of ["doc:settings", `doc:setup:${other}`]) place(state, name, json(state.local[name]))
  change?.(state)
  return state
}
// The Settings document's previous generation, superseded in every seed below, shows that a cleanup pass ran.
const settingsChunks = (state: State) => chunks("doc:settings", { ...json(state.local["doc:settings"]), gen: "settings-old", at: 0, padding: "x".repeat(9000) })

test("rewriting a large filter frees its old chunks, so edits keep fitting the synced copy", async () => {
  const seed = liveSeed(state => place(state, selected, filter("selected-0", 1, 150))),
    world = createWorld(removedAt, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    await world.settle()
    for (let round = 1; round <= 8; round++) {
      const edit = { acct, playlist: selectedPlaylist, channel: channel(1000 + round), action: "list", mode: null, clearListedChannels: "not-confirmed" } as const
      expect({ round, result: await owner.changeFilterChannel(ui, edit) }).toEqual({ round, result: { kind: "result", result: { ok: true } } })
      await world.settle()
    }
    // The fixture's unreadable "old" chunk stays, as nothing proves which generation it belongs to.
    expect(json(here.state().local[selected]).gen).toBe("here-8")
    expect(generations(world.sync, selected)).toEqual(["here-8", "old"])
    const synced = here.mutations.filter(mutation => mutation.kind.startsWith("sync."))
    expect(synced.map(mutation => mutation.kind.split(":")[0])).toEqual(Array.from({ length: 8 }, () => ["sync.set", "sync.remove"]).flat())
    for (const [index, mutation] of synced.entries()) if (index > 0) expect(mutation.mono - synced[index - 1]!.mono).toBeGreaterThanOrEqual(5000)
  } finally {
    await owner.dispose()
  }
})

const older = filter("kept-old", 10, 70),
  current = filter("kept-current", 20, 70)
const chunkCases: Record<string, { readonly current: JsonObject; readonly present: JsonObject; readonly removed: boolean; readonly change?: (state: State) => void; readonly status?: string }> = {
  "removes an older generation under a pointer to a newer one": { current, present: chunks(kept, older), removed: true },
  "removes an older generation under a single-item document": { current: filter("kept-current", 20, 1), present: chunks(kept, older), removed: true },
  "removes an older generation under a tombstone": { current: { v: 1, gen: "kept-current", at: 20, by: "writer", deleted: true }, present: chunks(kept, older), removed: true },
  "keeps a newer generation whose pointer hasn't arrived": { current, present: chunks(kept, filter("kept-newer", 30, 70)), removed: false },
  "keeps an older generation missing a chunk": { current, present: without(chunks(kept, older), [`${base(kept)}@kept-old.1`]), removed: false },
  "keeps a new document's chunks while its base hasn't arrived": { current, present: chunks(`doc:filter:${acct}:PL_new`, filter("new", 30, 70)), removed: false },
  "keeps every chunk of a document a newer version wrote": {
    current,
    present: chunks(kept, older),
    removed: false,
    change: state => {
      state.sync[base(kept)] = { v: 2, gen: "kept-future", at: 30, by: "elsewhere", data: { future: true } }
    },
    status: "update-needed"
  },
  "keeps keys that only look like chunks": {
    current,
    present: Object.fromEntries(
      [`${base(kept)}@kept-old.x`, `${base(kept)}@kept-old.01`, `${base(kept)}@.0`, `s:list:${acct}@kept-old.0`, `s:filter:${acct}:PL kept@kept-old.0`].map(key => [key, "{}"])
    ),
    removed: false
  }
}

test.each(Object.keys(chunkCases))("a cleanup pass %s", async name => {
  const { current, present, removed, change, status } = chunkCases[name]!
  const seed = liveSeed(state => {
    place(state, kept, current)
    Object.assign(state.sync, settingsChunks(state), present)
    change?.(state)
  })
  const world = createWorld(removedAt, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  const started = world.mono()
  try {
    await owner.startSync()
    await world.settle()
    const gone = [...Object.keys(settingsChunks(seed)), ...(removed ? Object.keys(present) : [])]
    expect(world.sync).toEqual(without(seed.sync, gone))
    expect(here.state().local).toEqual(status ? { ...seed.local, sync: { ...(seed.local.sync as JsonObject), status } } : seed.local)
    const [cleanup, ...rest] = here.mutations.filter(mutation => mutation.kind.startsWith("sync."))
    expect(rest).toEqual([])
    expect(cleanup?.kind.startsWith("sync.remove:") && removedNames(cleanup).sort()).toEqual(gone.sort())
    expect(cleanup!.mono).toBeGreaterThanOrEqual(started + 5000)
  } finally {
    await owner.dispose()
  }
})

test.each(["chunks first", "pointer first"] as const)("another browser's rewrite arriving %s keeps every chunk until it is whole, then frees the old ones", async order => {
  const rewrite = { ...filter("kept-rewrite", 30, 71), by: "elsewhere" },
    seed = liveSeed(state => place(state, kept, current)),
    world = createWorld(removedAt, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  const items = encoded(kept, rewrite),
    early = order === "chunks first" ? without(items, [base(kept)]) : { [base(kept)]: items[base(kept)]!, [`${base(kept)}@kept-rewrite.0`]: items[`${base(kept)}@kept-rewrite.0`]! }
  try {
    await owner.startSync()
    await world.settle()
    Object.assign(world.sync, copy(early))
    world.changed()
    await world.settle()
    expect(world.sync).toEqual({ ...seed.sync, ...early })
    expect(here.state().local[kept]).toEqual(current)
    Object.assign(world.sync, copy(items))
    world.changed()
    await world.settle()
    expect(here.state().local[kept]).toEqual(rewrite)
    expect(generations(world.sync, kept)).toEqual(["kept-rewrite"])
    expect(world.sync).toEqual({ ...without(seed.sync, Object.keys(chunks(kept, current))), ...items })
  } finally {
    await owner.dispose()
  }
})

test("two browsers removing the same superseded chunks converge", async () => {
  const seed = liveSeed(state => {
    place(state, kept, current)
    Object.assign(state.sync, chunks(kept, older))
  })
  const world = createWorld(removedAt, seed.sync),
    first = world.join("first", seed),
    second = world.join("second", { ...seed, local: { ...seed.local, device: { ...json(seed.local.device), id: "second" } } })
  const one = first.owner(),
    two = second.owner()
  try {
    await Promise.all([one.startSync(), two.startSync()])
    await world.settle()
    expect(world.sync).toEqual(without(seed.sync, Object.keys(chunks(kept, older))))
    expect(first.state().local).toEqual(seed.local)
    expect([...first.mutations, ...second.mutations].filter(mutation => mutation.kind.startsWith("sync.set"))).toEqual([])
  } finally {
    await one.dispose()
    await two.dispose()
  }
})

test("a pending edit refused because the filter's own old chunks fill the synced copy goes out once they are removed", async () => {
  const dead = ["selected-dead-1", "selected-dead-2", "selected-dead-3"].map((gen, index) => chunks(selected, filter(gen, index + 1, 150))),
    edit = filter("selected-pending", 20, 160)
  const seed = liveSeed(state => {
    place(state, selected, filter("selected-1", 10, 150))
    Object.assign(state.sync, ...dead)
    state.local[selected] = copy(edit)
  })
  const items = (sync: JsonObject) => Object.entries(sync).map(([key, value]) => ({ key, value }))
  expect(projectSyncWrite({ current: items(seed.sync), set: items(encoded(selected, edit)), limits: "quota" }).kind).toBe("full")
  const world = createWorld(removedAt, seed.sync),
    here = world.join("here", seed),
    owner = here.owner()
  try {
    await owner.startSync()
    await world.settle()
    const synced = here.mutations.filter(mutation => mutation.kind.startsWith("sync."))
    expect(synced.map(mutation => mutation.kind.split(":")[0])).toEqual(["sync.remove", "sync.set", "sync.remove"])
    expect(removedNames(synced[0]!).sort()).toEqual(dead.flatMap(Object.keys).sort())
    for (const [index, mutation] of synced.entries()) if (index > 0) expect(mutation.mono - synced[index - 1]!.mono).toBeGreaterThanOrEqual(5000)
    expect(generations(world.sync, selected)).toEqual(["old", "selected-pending"])
    expect(here.state().local[selected]).toEqual(edit)
    expect(pushed(here.state().local)[selected]).toBe("selected-pending")
    expect(json(here.state().local.sync).status).toBe("ok")
  } finally {
    await owner.dispose()
  }
})

// The plan on its own, including states where planSyncWrite stops the writer's pass before any cleanup turn.
const plannerCases: Record<string, { readonly change: (state: State) => void; readonly removed: boolean }> = {
  "removes an older generation under a pointer to a newer one": { change: () => undefined, removed: true },
  "removes an older generation that ties the base's time and loses on its writer": {
    change: state => Object.assign(state.sync, chunks(kept, { ...older, at: 20, by: "another" })),
    removed: true
  },
  "keeps a generation that ties the base's time and wins on its writer": {
    change: state => Object.assign(state.sync, chunks(kept, { ...older, at: 20, by: "zeta" })),
    removed: false
  },
  "keeps an older generation under a null base": {
    change: state => {
      state.sync[base(kept)] = null
    },
    removed: false
  },
  "keeps an older generation under a pointer whose own chunks are still arriving": {
    change: state => Object.assign(state.sync, without(encoded(kept, { ...filter("kept-rewrite", 30, 71), by: "elsewhere" }), [`${base(kept)}@kept-rewrite.1`])),
    removed: false
  },
  "keeps an older generation under an unreadable base": {
    change: state => {
      state.sync[base(kept)] = { v: 1, gen: "kept-broken", at: 30, by: "elsewhere" }
    },
    removed: false
  },
  "removes an older generation while this browser has a pending push": {
    change: state => {
      state.local[kept] = { ...current, gen: "kept-pending", at: 25 }
    },
    removed: true
  },
  "keeps the generation this browser holds before it has received the newer base": {
    change: state => {
      state.local[kept] = copy(older)
      pushed(state.local)[kept] = "kept-old"
    },
    removed: false
  },
  "keeps an older generation in another browser's history": {
    change: state => {
      state.sync["s:meta"] = { ...json(state.sync["s:meta"]), id: "other" }
    },
    removed: false
  },
  "keeps an older generation while a reset is under way": {
    change: state => {
      state.sync["s:meta"] = { ...json(state.sync["s:meta"]), reset: true }
    },
    removed: false
  }
}

test.each(Object.keys(plannerCases))("the superseded-chunk plan %s", name => {
  const { change, removed } = plannerCases[name]!
  const seed = liveSeed(state => {
    place(state, kept, current)
    Object.assign(state.sync, chunks(kept, older))
    change(state)
  })
  expect(planSupersededChunkCleanup({ local: seed.local, sync: seed.sync, wall: removedAt })).toEqual(removed ? Object.keys(chunks(kept, older)).sort() : [])
})
