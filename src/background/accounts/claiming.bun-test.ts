import { expect, test } from "bun:test"
import { defaultDevice, isPlaylistId, type AccountKey, type PlaylistId } from "../../shared/model"
import type { ClaimAuthority, ClaimTransactionResult } from "../store/local-claim-writer"
import { claimLookupsKey, createClaiming, readOwnedPlaylists, type OwnedPlaylistsRead } from "./claiming"
import { seeOpenTabs } from "./open-tabs"
import { a, b, object, seed, signedIn, success, world } from "../../../tools/fixtures/accounts-label/harness"
import { identity, recorded, response } from "../../../tools/fixtures/gateway-playlists/specimens"
import captured from "../../../tools/live-checks/claim-ownership/specimen.json"

type World = ReturnType<typeof world>
const owned = playlist("PLclaimed")
const source = { from: "1.5.0", autoAdd: [owned], shortcutPlaylist: null, filters: {}, at: 1 }
const ownsClaimed: OwnedPlaylistsRead = async authority => ({ kind: "owned", authority, ownedPlaylistIds: new Set([owned]) })

function playlist(value: string): PlaylistId {
  if (!isPlaylistId(value)) throw Error("Invalid synthetic playlist")
  return value
}
/** The accounts-label world after a 1.x upgrade and Agree: complete Device with consent, and a pending `unclaimed` setup. */
function claimable(unclaimed: object = source) {
  const initial = seed()
  initial.local.device = object(JSON.parse(JSON.stringify({ ...defaultDevice("fixture"), consent: { v: 2, at: 1 } })))
  initial.local.unclaimed = object(structuredClone(unclaimed))
  return initial
}
const claimOf = async (h: World, context = h.context()) => (await h.accounts.onSeen(context)).claim
/** Answers the tab's jobs as the world's tab does, except `ownedPlaylists`, which `answer` gives. */
function ownedPlaylistsAnswer(h: World, answer: () => Promise<unknown>) {
  h.script(async (_tab, invocation) => (invocation.job.kind === "ownedPlaylists" ? answer() : success({ name: "Original" })))
}
const ownershipRuns = (h: World) => h.calls.filter(call => call.kind === "run" && call.invocation.job.kind === "ownedPlaylists")

test("production's read claims the 1.x setup through the tab's ownership job and drops the collaborative playlist", async () => {
  // The 2026-12-01 capture with synthetic IDs: PLsynthetic0003 is a playlist the account made, PLsynthetic0005… a collaborative one.
  const made = playlist("PLsynthetic0003"),
    collaborative = playlist("PLsynthetic0005aaaaaaaaaaaaaaaaaaa")
  const h = world(claimable({ ...source, autoAdd: [made, collaborative] })),
    page = recorded()
  page.scripts.push(response({ ...identity(), ...captured.addTo[0]?.body }), response({ ...identity(), ...captured.library[0]?.body }))
  ownedPlaylistsAnswer(h, () => page.gateway.run({ kind: "ownedPlaylists" }))
  try {
    const claim = await claimOf(h)
    expect(claim).toMatchObject({ kind: "owner", result: { kind: "committed", write: { kind: "resolved" } } })
    expect(ownershipRuns(h)).toEqual([{ kind: "run", tabId: 1, invocation: { job: { kind: "ownedPlaylists" }, acct: a }, milliseconds: 10_000 }])
    expect(page.calls.map(call => call.spec.path)).toEqual(["playlist/get_add_to_playlist", "browse"])
    expect(h.stored().unclaimed).toBeNull()
    expect(object(h.stored().device).claimNotice).toMatchObject({ acct: a, dropped: 1, claim: { autoAddAdded: 1, playlists: [made] } })
    const setup = JSON.stringify(object(h.stored()[`doc:setup:${a}`]).data)
    expect(setup).toContain(made)
    expect(setup).not.toContain(collaborative)
  } finally {
    page.gateway.dispose()
    await h.dispose()
  }
})

test("an account whose first setup comes from a claim has its name before the next page loads", async () => {
  const made = playlist("PLsynthetic0003"),
    initial = claimable({ ...source, autoAdd: [made] })
  delete initial.local[`doc:setup:${a}`]
  delete initial.local[`cache:${a}`]
  const h = world(initial)
  h.script(async (_tab, invocation) =>
    invocation.job.kind === "ownedPlaylists" ? { ok: true, route: "accounts-label-fixture", data: ["WL", made] } : success({ name: "Alex Doe", handle: "@alexdoe" })
  )
  try {
    const seen = await h.accounts.onSeen(h.context())
    expect(seen.claim).toMatchObject({ kind: "owner", result: { kind: "committed" } })
    expect(seen.label).toMatchObject({ kind: "completed", acct: a, result: { kind: "committed" } })
    expect(h.label()).toEqual({ name: "Alex Doe", handle: "@alexdoe" })
  } finally {
    await h.dispose()
  }
})

test.each([
  ["another account's page loads", {}, b],
  ["the last account's page loads again", { lastAccount: b }, b],
  ["the last account's page loads again and its bookkeeping fails", { lastAccount: b, fault: "rejected-unchanged" }, b]
] as const)("a claim that ends after %s leaves that account the last one", async (_name, { lastAccount, fault }: { lastAccount?: AccountKey; fault?: "rejected-unchanged" }, last) => {
  const made = playlist("PLsynthetic0003"),
    initial = claimable({ ...source, autoAdd: [made] }),
    asked = Promise.withResolvers<void>(),
    answer = Promise.withResolvers<unknown>()
  delete initial.local[`doc:setup:${a}`]
  delete initial.local[`cache:${a}`]
  if (lastAccount) initial.local.lastAccount = lastAccount
  const h = world(initial)
  h.script(async (_tab, invocation) => {
    if (invocation.job.kind !== "ownedPlaylists") return success({ name: "Alex Doe" })
    asked.resolve()
    return answer.promise
  })
  try {
    const first = h.accounts.onSeen(h.context())
    await asked.promise
    if (fault) h.fault("metadata", fault)
    const other = h.accounts.onSeen(h.context(b, 2))
    // The other page's own claim waits behind this one, so only its account's bookkeeping is done by now.
    await Bun.sleep(20)
    h.fault("metadata", "none")
    answer.resolve({ ok: true, route: "accounts-label-fixture", data: ["WL", made] })
    expect((await first).claim).toMatchObject({ kind: "owner", result: { kind: "committed" } })
    expect((await other).label.kind).toBe(fault ? "owner" : "completed")
    expect(h.label()).toMatchObject({ name: "Alex Doe" })
    expect(h.stored().lastAccount).toBe(last)
  } finally {
    await h.dispose()
  }
})

const noOwnership: readonly (readonly [string, () => Promise<unknown>])[] = [
  ["the page has no answer", async () => ({ ok: false, reason: "unavailable" })],
  ["the tab switched account", async () => ({ ok: false, reason: "accountChanged" })],
  ["the answer lacks Watch later", async () => success({ name: "Original" })],
  ["the tab stops answering", () => Promise.reject(Error("Synthetic lost tab"))]
]
for (const [change, answer] of noOwnership)
  test(`production's read leaves the 1.x setup unclaimed when ${change}`, async () => {
    const h = world(claimable())
    ownedPlaylistsAnswer(h, answer)
    try {
      expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "ownership" } })
      expect(ownershipRuns(h)).toHaveLength(1)
      expect(h.stored().unclaimed).toEqual(source)
      expect(object(h.stored().device).claimNotice).toBeNull()
      expect(h.removal.state().session[claimLookupsKey]).toEqual({ session: "browser-session-1", looked: [a] })
    } finally {
      await h.dispose()
    }
  })

test("a YouTube Music tab or a stopped claim never asks the tab, so the account keeps its lookup", async () => {
  const h = world(claimable())
  try {
    const context = h.context(),
      music = { ...context, tab: { ...context.tab, site: "music" as const } },
      authority: ClaimAuthority = { acct: a, lease: "tab:1", browserSession: "s", consentGeneration: "c", signedIn: true, incognito: false },
      read = readOwnedPlaylists(h.native)
    h.tabs.set(1, music.tab)
    expect(await h.claiming.onSeen(music)).toEqual({ kind: "unavailable", reason: "authority" })
    expect(await read(authority, music.tab, new AbortController().signal)).toEqual({ kind: "unavailable" })
    expect(await read(authority, context.tab, AbortSignal.abort())).toEqual({ kind: "unavailable" })
    expect(ownershipRuns(h)).toEqual([])
    expect(h.removal.state().session).not.toHaveProperty(claimLookupsKey)
  } finally {
    await h.dispose()
  }
})

test("an owned-set read commits the claim through the production host", async () => {
  const h = world(claimable()),
    asked: { authority: ClaimAuthority; tabId: number }[] = []
  h.ownership(async (authority, tab, signal) => {
    asked.push({ authority, tabId: tab.tabId })
    return ownsClaimed(authority, tab, signal)
  })
  try {
    const claim = await claimOf(h)
    expect(claim).toMatchObject({ kind: "owner", result: { kind: "committed", write: { kind: "resolved" } } })
    expect(asked).toEqual([{ authority: { acct: a, lease: "tab:1", browserSession: "browser-session-1", consentGeneration: "0:2:1", signedIn: true, incognito: false }, tabId: 1 }])
    expect(h.stored().unclaimed).toBeNull()
    const notice = object(h.stored().device).claimNotice
    expect(notice).toMatchObject({ acct: a, claim: { autoAddAdded: 1, playlists: [owned] } })
    expect<unknown>(claim).toEqual({ kind: "owner", result: { kind: "committed", notice, write: { kind: "resolved" } } })
    expect(JSON.stringify(object(h.stored()[`doc:setup:${a}`]).data)).toContain(owned)
    expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "consumed" } })
    expect(asked).toHaveLength(1)
  } finally {
    await h.dispose()
  }
})

test("the ownership read may wait for the store's lane, as loading a tab's jobs file does", async () => {
  const h = world(claimable())
  h.ownership(async (authority, tab, signal) => {
    await h.owner.readSetup(authority.acct)
    return ownsClaimed(authority, tab, signal)
  })
  try {
    expect(await claimOf(h)).toMatchObject({ kind: "owner", result: { kind: "committed" } })
  } finally {
    await h.dispose()
  }
}, 5000)

test("a committed claim tells open tabs that the account's setup changed, and a refused one doesn't", async () => {
  const h = world(claimable()),
    changes: unknown[] = []
  h.owner.subscribeView(change => changes.push(change))
  try {
    ownedPlaylistsAnswer(h, async () => ({ ok: false, reason: "unavailable" }))
    await h.claiming.onSeen(h.context(b, 2))
    expect(changes).toEqual([])
    h.ownership(ownsClaimed)
    expect(await h.claiming.onSeen(h.context())).toMatchObject({ kind: "committed" })
    expect(changes).toEqual([{ kind: "setup-changed", source: "local", acct: a }])
  } finally {
    await h.dispose()
  }
})

test("an account whose lookups bring no answer gets two per browser session, and a worker restart keeps the budget", async () => {
  const looked: AccountKey[] = []
  const counting: OwnedPlaylistsRead = async authority => {
    looked.push(authority.acct)
    return { kind: "unavailable" }
  }
  const h = world(claimable())
  h.ownership(counting)
  try {
    for (let lookup = 0; lookup < 2; lookup++) expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "ownership" } })
    expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "checked-this-session" } })
    const context = h.context(),
      calls = h.calls.length,
      reads = () => h.removal.io.filter(row => row.kind === "local.get" && row.phase === "invoked").length,
      before = reads()
    expect(await h.claiming.onSeen(context)).toEqual({ kind: "unavailable", reason: "checked-this-session" })
    expect(h.calls, "a looked-up account's hello pings no tab").toHaveLength(calls)
    expect(reads() - before, "and reads only the unclaimed key").toBe(1)
    expect(await claimOf(h, h.context(b, 2))).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "ownership" } })
    expect(looked).toEqual([a, a, b])
  } finally {
    await h.dispose()
  }
  const restarted = world(h.removal.state())
  restarted.ownership(counting)
  try {
    expect(await claimOf(restarted)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "checked-this-session" } })
    expect(looked).toEqual([a, a, b])
    // A new browser session starts with empty session storage, so the budget starts over.
    restarted.removal.foreign(state => {
      delete state.session[claimLookupsKey]
    })
    expect(await claimOf(restarted)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "ownership" } })
    expect(looked).toEqual([a, a, b, a])
    expect(restarted.stored().unclaimed).toEqual(source)
  } finally {
    await restarted.dispose()
  }
})

test("a claim whose first lookup brought no answer commits on the next hello, also after a worker restart", async () => {
  const h = world(claimable())
  ownedPlaylistsAnswer(h, async () => ({ ok: false, reason: "unavailable" }))
  try {
    expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "ownership" } })
  } finally {
    await h.dispose()
  }
  const restarted = world(h.removal.state())
  restarted.ownership(ownsClaimed)
  try {
    expect(await claimOf(restarted)).toMatchObject({ kind: "owner", result: { kind: "committed" } })
  } finally {
    await restarted.dispose()
  }
})

test("a complete answer without a match is final for the browser session", async () => {
  const h = world(claimable())
  let lookups = 0
  h.ownership(async authority => {
    lookups++
    return { kind: "owned", authority, ownedPlaylistIds: new Set([playlist("PLsomeoneElse")]) }
  })
  try {
    expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "no-match" } })
    expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "checked-this-session" } })
    expect(lookups).toBe(1)
    expect(h.stored().unclaimed).toEqual(source)
  } finally {
    await h.dispose()
  }
})

test("two tabs of one account look once at the same time, and the later hello can still use the second lookup", async () => {
  const h = world(claimable()),
    answers: (() => void)[] = []
  h.ownership(() => new Promise(resolve => answers.push(() => resolve({ kind: "unavailable" }))))
  try {
    const first = h.claiming.onSeen(h.context()),
      second = h.claiming.onSeen(h.context(a, 2))
    expect(await second).toEqual({ kind: "unavailable", reason: "checked-this-session" })
    expect(answers).toHaveLength(1)
    answers[0]?.()
    expect(await first).toEqual({ kind: "unavailable", reason: "ownership" })
    h.ownership(ownsClaimed)
    expect(await h.claiming.onSeen(h.context(a, 2))).toMatchObject({ kind: "committed" })
  } finally {
    await h.dispose()
  }
})

test("two accounts that finish at the same time both keep their used lookups", async () => {
  const h = world(claimable())
  let stored: Readonly<Record<string, unknown>> = { [claimLookupsKey]: { session: "one", looked: [] } }
  const claiming = createClaiming({
    // Both claims run side by side here, so every budget write can meet the other account's.
    owner: {
      async claim(host) {
        const read = await host.authority.read()
        if (read.kind !== "ready") return { kind: "unavailable", reason: "authority" }
        if (!(await host.session.takeLookup(read.authority))) return { kind: "unavailable", reason: "checked-this-session" }
        return (await host.ownership.lookup(read.authority)).kind === "owned" ? { kind: "no-match" } : { kind: "unavailable", reason: "ownership" }
      }
    },
    native: h.native,
    local: { get: async keys => Object.fromEntries(keys.filter(key => Object.hasOwn(h.stored(), key)).map(key => [key, h.stored()[key]])) },
    session: {
      async get() {
        const now = stored
        await Bun.sleep(1)
        return now
      },
      async set(items) {
        stored = items
      }
    },
    ownership: ownsClaimed,
    newSession: () => "unused"
  })
  try {
    const results = await Promise.all([claiming.onSeen(h.context(a, 1)), claiming.onSeen(h.context(b, 2))])
    expect(results).toEqual([{ kind: "no-match" }, { kind: "no-match" }])
    const { looked } = object(stored[claimLookupsKey])
    expect([...(looked as AccountKey[])].sort()).toEqual([a, a, b, b].sort())
  } finally {
    claiming.dispose()
    await h.dispose()
  }
})

const changedMeanwhile: readonly (readonly [string, (state: ReturnType<typeof seed>) => void, ClaimTransactionResult])[] = [
  ["the 1.x setup is discarded", state => (state.local.unclaimed = null), { kind: "consumed" }],
  ["sync is turned on", state => (object(state.local.device).syncOn = true), { kind: "unavailable", reason: "sync-on" }]
]
for (const [change, apply, result] of changedMeanwhile)
  test(`a claim writes nothing when ${change} during the ownership lookup`, async () => {
    const h = world(claimable()),
      setup = structuredClone(h.stored()[`doc:setup:${a}`])
    h.ownership(async (authority, tab, signal) => {
      h.removal.foreign(apply)
      return ownsClaimed(authority, tab, signal)
    })
    try {
      expect(await claimOf(h)).toEqual({ kind: "owner", result })
      expect(object(h.stored().device).claimNotice).toBeNull()
      expect(h.stored()[`doc:setup:${a}`]).toEqual(setup)
    } finally {
      await h.dispose()
    }
  })

test("claiming that stops during the ownership lookup leaves the 1.x setup unclaimed", async () => {
  const h = world(claimable())
  h.ownership(async (authority, tab, signal) => {
    h.claiming.dispose()
    return ownsClaimed(authority, tab, signal)
  })
  try {
    expect(await claimOf(h)).toMatchObject({ kind: "owner", result: { kind: "unavailable" } })
    expect(h.stored().unclaimed).toEqual(source)
  } finally {
    await h.dispose()
  }
})

test("a page that is busy for five seconds after the ownership lookup still gets its claim", async () => {
  const h = world(claimable()),
    ping = h.native.ping
  let busy = 0
  h.native.ping = async (tabId, milliseconds, signal) => {
    if (milliseconds < busy) return { kind: "failed", failure: "timeout" }
    busy = 0
    return ping(tabId, milliseconds, signal)
  }
  h.ownership(async (authority, tab, signal) => {
    busy = 5_000
    return ownsClaimed(authority, tab, signal)
  })
  try {
    expect(await claimOf(h)).toMatchObject({ kind: "owner", result: { kind: "committed" } })
    expect(h.stored().unclaimed).toBeNull()
  } finally {
    await h.dispose()
  }
})

const midLookup: readonly (readonly [string, (h: World) => void])[] = [
  ["the tab switches account", h => h.pings.set(1, signedIn(b))],
  ["the tab closes", h => h.tabs.delete(1)],
  [
    "the tab leaves its site",
    h => {
      const tab = h.tabs.get(1)
      if (tab) h.tabs.set(1, { ...tab, site: "music" })
    }
  ],
  [
    "consent is withdrawn",
    h =>
      h.removal.foreign(state => {
        object(state.local.device).consent = null
      })
  ],
  [
    "consent is agreed again",
    h =>
      h.removal.foreign(state => {
        object(state.local.device).consent = { v: 2, at: 2 }
      })
  ],
  [
    "the browser session changes",
    h =>
      h.removal.foreign(state => {
        state.session[claimLookupsKey] = { session: "another-session", looked: [] }
      })
  ]
]
for (const [change, apply] of midLookup)
  test(`a claim turns stale when ${change} during the ownership lookup`, async () => {
    const h = world(claimable())
    h.ownership(async (authority, tab, signal) => {
      apply(h)
      return ownsClaimed(authority, tab, signal)
    })
    try {
      expect(await claimOf(h)).toEqual({ kind: "owner", result: { kind: "unavailable", reason: "stale" } })
      expect(h.stored().unclaimed).toEqual(source)
      expect(object(h.stored().device).claimNotice).toBeNull()
    } finally {
      await h.dispose()
    }
  })

test("a claim needs consent, a normal tab that still answers for the account, and live claiming", async () => {
  const h = world(claimable())
  h.ownership(ownsClaimed)
  try {
    expect(await h.claiming.onSeen(h.context(a, 9, true))).toEqual({ kind: "unavailable", reason: "authority" })
    const context = h.context()
    h.pings.delete(1)
    expect(await h.claiming.onSeen(context)).toEqual({ kind: "unavailable", reason: "authority" })
    h.pings.set(1, context.info)
    h.removal.foreign(state => {
      object(state.local.device).consent = null
    })
    expect(await h.claiming.onSeen(context)).toEqual({ kind: "unavailable", reason: "authority" })
    h.removal.foreign(state => {
      object(state.local.device).consent = { v: 2, at: 1 }
    })
    h.claiming.dispose()
    expect(await h.claiming.onSeen(context)).toEqual({ kind: "unavailable", reason: "authority" })
    expect(h.stored().unclaimed).toEqual(source)
    expect(h.removal.state().session).not.toHaveProperty(claimLookupsKey)
  } finally {
    await h.dispose()
  }
})

test("a hello with no 1.x setup, or one already claimed, never reaches the tab or the session budget", async () => {
  const initial = seed()
  delete initial.local.unclaimed
  const h = world(initial)
  try {
    const context = h.context(),
      calls = h.calls.length
    expect(await h.claiming.onSeen(context)).toEqual({ kind: "absent" })
    h.removal.foreign(state => {
      state.local.unclaimed = null
    })
    expect(await h.claiming.onSeen(context)).toEqual({ kind: "consumed" })
    expect(h.calls).toHaveLength(calls)
    expect(h.removal.state().session).not.toHaveProperty(claimLookupsKey)
  } finally {
    await h.dispose()
  }
})

test("after Agree, the most recently used open tab's account claims without a reload, through Accounts", async () => {
  const h = world(claimable())
  h.ownership(ownsClaimed)
  try {
    h.context(a, 1)
    h.context(b, 2)
    const shown: AccountKey[] = []
    await seeOpenTabs(
      {
        native: h.native,
        ensureCore: async () => false,
        async seen(context) {
          if (context.info.signedIn) shown.push(context.info.acct)
          return h.accounts.onSeen(context)
        }
      },
      new AbortController().signal
    )
    expect(shown).toEqual([b, a])
    expect(h.stored().unclaimed).toBeNull()
    expect(object(h.stored().device).claimNotice).toMatchObject({ acct: b })
    expect(h.removal.state().session[claimLookupsKey]).toEqual({ session: "browser-session-1", looked: [b] })
  } finally {
    await h.dispose()
  }
})
