import { describe, expect, test } from "bun:test"
import { noAuthorityHost } from "../../../tools/fixtures/claim-transaction/hosts"
import { createHash } from "node:crypto"
import { createLocalFilterWriter, type LocalWriteStorage, type SyncStorage } from "./local-filter-writer"
import { keySettingsProgressKey } from "./key-settings-progress"
import { featureProgressKey } from "./feature-settings-progress"
import { receivedResetKey } from "./sync-reset-receive"
import { settingsImportKey } from "./settings-import-persistence"
import { pendingSyncJoinKey } from "./sync-join-persistence"
import { selectSettingsFileSource } from "./settings-file-read"
import { nativeAccountRemovalHost } from "./account-removal-execution"
import { nativeSettingsImportHost } from "./settings-import-execution"
import type { SessionStorage } from "./session-memory"
import { exportFile } from "../../shared/settings-file"
import { CONSENT_VERSION, defaultDevice, isVideoId } from "../../shared/model"
import type { JsonValue } from "../../shared/contracts/json"
import { accountA, harness, normal, seed, selected } from "../../../tools/fixtures/settings-file-owner/harness"
import recorded from "./local-filter-writer.access.json"

// Each writer entry point meets the owner's access gates: a pending key, feature, reset or import continuation, a held consent protocol, a held join, and disposal.
// These cells record what every entry answers, and which storage reads and writes it makes, under each gate on its own and in the combinations whose order matters.
const conditions: Record<string, Record<string, unknown>> = {
  open: {},
  key: { [keySettingsProgressKey]: "invalid" },
  feature: { [featureProgressKey]: "invalid" },
  reset: { [receivedResetKey]: "invalid" },
  import: { [settingsImportKey]: "invalid" },
  protocol: { "consent:state": "invalid" },
  join: { [pendingSyncJoinKey]: "invalid" },
  "feature+reset+import": { [featureProgressKey]: "invalid", [receivedResetKey]: "invalid", [settingsImportKey]: "invalid" },
  "reset+import": { [receivedResetKey]: "invalid", [settingsImportKey]: "invalid" },
  "key+feature": { [keySettingsProgressKey]: "invalid", [featureProgressKey]: "invalid" },
  "key+join": { [keySettingsProgressKey]: "invalid", [pendingSyncJoinKey]: "invalid" },
  "import+protocol": { [settingsImportKey]: "invalid", "consent:state": "invalid" }
}

const video = "dQw4w9WgXcQ"
if (!isVideoId(video)) throw Error("synthetic-video")
const source = selectSettingsFileSource(seed())
if (source.kind !== "source") throw Error("missing-source")
const exported = exportFile({ source: source.source, version: "2.0.0", date: "2026-10-30" })
if (exported.kind !== "exported") throw Error("missing-file")
const fileText = exported.file.text

type Writer = ReturnType<typeof createLocalFilterWriter>
const entries: Record<string, (writer: Writer) => Promise<unknown>> = {
  read: writer => writer.read("settings"),
  readSetup: writer => writer.readSetup(accountA),
  readClaimNotice: writer => writer.readClaimNotice(),
  exportSettings: writer => writer.exportSettings(normal),
  prepareSettingsImport: writer => writer.prepareSettingsImport(normal, fileText),
  resumeSettingsImport: writer => writer.resumeSettingsImport(normal),
  change: writer => writer.change(normal, { acct: accountA, playlist: selected, desired: { mode: "allow", on: false }, clearListedChannels: "not-confirmed" }),
  removeKeptFilters: writer => writer.removeKeptFilters(normal),
  changeKeySetting: writer => writer.changeKeySetting(normal, { kind: "shortcut-add" }, "principal"),
  changeFeatureSetting: writer => writer.changeFeatureSetting(normal, { kind: "feature", feature: "quick-save", value: false }),
  changeSharedSetting: writer => writer.changeSharedSetting(normal, { kind: "theme", value: "dark" }),
  changeDeviceSetting: writer => writer.changeDeviceSetting(normal, { field: "recentAdds", value: false }),
  markUpgradeNote: writer => writer.markUpgradeNote("opened"),
  prepareAccountRemoval: writer => writer.prepareAccountRemoval(normal, accountA),
  readAgreement: writer => writer.readAgreement(normal),
  readWithdrawnWork: writer => writer.readWithdrawnWork(normal),
  // Recovers every held job in the order the review lists them, so each continuation's own execution runs under the others.
  recoverWithdrawnWork: async writer => {
    const held = await writer.readWithdrawnWork(normal)
    if (held.kind !== "held") return held
    const recovered: unknown[] = []
    for (const row of held.work) if ("selection" in row) recovered.push(await writer.recoverWithdrawnWork(normal, { review: held.review, job: row.selection }))
    return recovered
  },
  readCanonicalAuthority: writer => writer.readCanonicalAuthority(normal),
  readInterimInstallation: writer => writer.readInterimInstallation(normal),
  readInterimRecovery: writer => writer.readInterimRecovery(),
  readSyncJoin: writer => writer.readSyncJoin(normal),
  receiveSyncReset: writer => writer.receiveSyncReset(),
  receiveSyncDocument: writer => writer.receiveSyncDocument({ kind: "settings" }),
  flushSync: writer => writer.flushSync(),
  readSession: writer => writer.readSession(),
  loadProgress: writer => writer.loadProgress({ acct: accountA, video, private: false }),
  readPlaylistCache: writer => writer.readPlaylistCache({ acct: accountA, private: false }),
  readAutoAddChoice: writer => writer.readAutoAddChoice(normal, { kind: "auto-add-read", acct: accountA, playlist: selected }),
  claim: writer => writer.claim(noAuthorityHost),
  discardUnclaimed: writer => writer.discardUnclaimed(normal)
}

function stable(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => {
    // A read hands out a fresh random lifetime each time.
    if (key === "lifetime") return "lifetime"
    if (item instanceof Error) return { error: item.name, message: item.message, ...Object.fromEntries(Object.entries(item)) }
    if (typeof item === "function") return "function"
    if (item instanceof Map || item instanceof Set) return [...item]
    return item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item
  })
}

function summary(outcome: { readonly thrown: boolean; readonly value: unknown }, trace: readonly string[]): string {
  const digest = createHash("sha256").update(stable({ outcome, trace })).digest("hex").slice(0, 10)
  if (outcome.thrown) return `throws ${outcome.value instanceof Error ? outcome.value.message : stable(outcome.value)} #${digest}`
  const describe = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? ["kind", "reason", "stage"].flatMap(name => (typeof (value as Record<string, unknown>)[name] === "string" ? [(value as Record<string, string>)[name]] : [])).join(" ") || "object"
      : stable(value)
  return `${Array.isArray(outcome.value) ? `[${outcome.value.map(describe).join(", ")}]` : describe(outcome.value)} #${digest}`
}

// A fault makes the nth local write or removal reject before it applies, or makes the reset notice unconfirmed.
type Fault = { readonly set?: number; readonly remove?: number; readonly notice?: "unconfirmed" }

function writerFor(gates: Record<string, unknown>, syncOn: boolean, fault: Fault = {}, initialRemote: Record<string, unknown> = {}) {
  let records: Record<string, unknown> = {
    ...seed(),
    device: { ...defaultDevice("synthetic-device"), consent: { v: CONSENT_VERSION, at: 1 }, syncOn },
    sync: { joined: syncOn ? "history-id" : null, pushed: {}, status: syncOn ? "ok" : "off", editedSinceOff: false },
    ...structuredClone(gates)
  }
  let remote: Record<string, unknown> = structuredClone(initialRemote)
  let memory: Record<string, unknown> = {}
  let sets = 0
  let removes = 0
  const trace: string[] = []
  const pick = (from: Record<string, unknown>, keys: readonly string[] | null) =>
    structuredClone(keys === null ? from : Object.fromEntries(keys.filter(key => Object.hasOwn(from, key)).map(key => [key, from[key]])))
  const local: LocalWriteStorage = {
    async get(keys) {
      trace.push(`get ${keys === null ? "*" : keys.join(",")}`)
      return pick(records, keys)
    },
    async set(items) {
      trace.push(`set ${Object.keys(items).sort().join(",")}`)
      if (++sets === fault.set) throw Error("set fault")
      records = { ...records, ...structuredClone(items) }
    }
  }
  const sync: SyncStorage = {
    async get() {
      trace.push("sync.get")
      return structuredClone(remote)
    },
    async set(items: Readonly<Record<string, JsonValue>>) {
      trace.push(`sync.set ${Object.keys(items).sort().join(",")}`)
      remote = { ...remote, ...structuredClone(items) }
    },
    subscribe() {
      trace.push("sync.subscribe")
      return () => trace.push("sync.unsubscribe")
    }
  }
  const session: SessionStorage = {
    async get() {
      trace.push("session.get")
      return structuredClone(memory)
    },
    async set(items) {
      trace.push(`session.set ${Object.keys(items).sort().join(",")}`)
      memory = { ...memory, ...structuredClone(items) }
    },
    async remove(keys) {
      const names = keys.map(key => `${key.kind}:${key.acct}`)
      trace.push(`session.remove ${names.join(",")}`)
      memory = Object.fromEntries(Object.entries(memory).filter(([name]) => !names.includes(name)))
    }
  }
  async function removeLocal(names: readonly string[]) {
    trace.push(`remove ${[...names].sort().join(",")}`)
    if (++removes === fault.remove) throw Error("remove fault")
    records = Object.fromEntries(Object.entries(records).filter(([name]) => !names.includes(name)))
  }
  let generation = 0
  const writer = createLocalFilterWriter({
    local,
    sync,
    removal: nativeAccountRemovalHost({ removeLocal, session }),
    settingsImport: nativeSettingsImportHost({ removeLocal, session }),
    resetReceive: {
      kind: "available",
      removeLocal,
      session,
      async publishNotice() {
        trace.push("notice")
        return fault.notice ?? "published"
      }
    },
    syncClock: {
      now: () => 1000,
      wallNow: () => 1_800_000_000_000,
      after(milliseconds) {
        trace.push(`after ${milliseconds}`)
        return () => trace.push("after.cancel")
      }
    },
    now: () => 100,
    generation: () => `generation-${++generation}`,
    allocateShortcut: () => "abc123",
    onSyncResult: result => trace.push(`sync.result ${stable(result)}`)
  })
  return { writer, trace, records: () => records }
}

const agreedConsent = {
  v: 1,
  kind: "consent-state",
  deviceId: "synthetic-device",
  generation: 1,
  lastAgreementAt: 1,
  legacyBasis: { kind: "observed", agreement: { v: CONSENT_VERSION, at: 1 } },
  state: { kind: "agreed", current: { v: CONSENT_VERSION, at: 1 }, prior: null }
}
const autoAddOn = (() => {
  const settings = structuredClone(seed()["doc:settings"]) as { data: { autoAdd: { on: boolean } } }
  settings.data.autoAdd.on = true
  return settings
})()

// A sync-on owner edits only against a remote copy of its own history.
const history = { "s:meta": { v: 1, id: "history-id", created: 1 } }
type Condition = { readonly local: Record<string, unknown>; readonly remote: Record<string, unknown> }

// Runs an operation whose write fails at the given fault, checks that it answered the expected failure, and returns what it leaves behind.
async function leftBy(syncOn: boolean, gates: Record<string, unknown>, fault: Fault, run: (writer: Writer) => Promise<{ readonly kind: string }>, failure: string, remote = syncOn ? history : {}) {
  const { writer, records } = writerFor(gates, syncOn, fault, remote)
  const result = await run(writer)
  if (result.kind !== failure) throw Error(`unexpected ${stable(result)}`)
  return { local: records(), remote }
}

// Each continuation a real operation leaves unfinished, so its own execution can resume it under the gates.
async function unfinished(syncOn: boolean): Promise<Record<string, Condition>> {
  // The added shortcut takes the first write, so the removal's settings write is the third and its terminal progress write the fourth.
  const removeShortcut = async (writer: Writer) => {
    const added = await writer.changeKeySetting(normal, { kind: "shortcut-add" }, "principal")
    if (added.kind !== "added") return added
    const id = added.id
    return writer.changeKeySetting(normal, { kind: "shortcut-remove", id, expected: { id, key: null, label: "", watchLaterOnEveryAccount: false } }, "principal")
  }
  const autoAddOff = (writer: Writer) => writer.changeFeatureSetting(normal, { kind: "feature", feature: "auto-add", value: false })
  const importFile = async (writer: Writer) => {
    const prepared = await writer.prepareSettingsImport(normal, fileText)
    if (prepared.kind !== "confirmation-required") return prepared
    return writer.importSettings(normal, { confirmation: prepared.confirmation, replace: "confirmed" })
  }
  const removeAccount = async (writer: Writer) => {
    const prepared = await writer.prepareAccountRemoval(normal, accountA)
    if (prepared.kind !== "confirmation-required") return prepared
    return writer.removeAccountSetup(normal, prepared.confirmation)
  }
  const left: Record<string, Condition> = {
    "key left before its effect": await leftBy(syncOn, {}, { set: 3 }, removeShortcut, "refused"),
    "key left after its effect": await leftBy(syncOn, {}, { set: 4 }, removeShortcut, "refused"),
    "feature left before its effect": await leftBy(syncOn, { "doc:settings": autoAddOn }, { set: 2 }, autoAddOff, "failed"),
    "feature left after its effect": await leftBy(syncOn, { "doc:settings": autoAddOn }, { set: 3 }, autoAddOff, "failed"),
    "import left at documents": await leftBy(syncOn, { "consent:state": agreedConsent }, { set: 2 }, importFile, "failed"),
    "import left at retire": await leftBy(syncOn, { "consent:state": agreedConsent }, { set: 5 }, importFile, "failed"),
    "import left at advance": await leftBy(syncOn, { "consent:state": agreedConsent }, { set: 3 }, importFile, "failed"),
    "account removal left at documents": await leftBy(syncOn, {}, { set: 2 }, removeAccount, "failed"),
    "account removal left by a removal": await leftBy(syncOn, {}, { remove: 1 }, removeAccount, "failed")
  }
  if (syncOn) {
    const reset = { "s:meta": { v: 1, reset: true, id: "reset", created: 1 } }
    left["reset left by its notice"] = await leftBy(syncOn, {}, { notice: "unconfirmed" }, writer => writer.receiveSyncReset(), "reset-held", reset)
    left["reset left by its marker"] = await leftBy(syncOn, {}, { set: 2 }, writer => writer.receiveSyncReset(), "reset-held", reset)
  }
  const pair = (base: string, other: string, key: string): Condition => ({ local: { ...left[base]!.local, [key]: left[other]!.local[key] }, remote: left[base]!.remote })
  left["key and feature left"] = pair("feature left before its effect", "key left before its effect", keySettingsProgressKey)
  left["key and import left"] = pair("import left at documents", "key left before its effect", keySettingsProgressKey)
  left["feature and import left"] = pair("import left at documents", "feature left before its effect", featureProgressKey)
  left["key and account removal left"] = pair("account removal left at documents", "key left before its effect", keySettingsProgressKey)
  left["import and account removal left"] = pair("account removal left at documents", "import left at documents", settingsImportKey)
  return left
}

async function answer(run: () => Promise<unknown>): Promise<{ readonly thrown: boolean; readonly value: unknown }> {
  try {
    return { thrown: false, value: await run() }
  } catch (error) {
    return { thrown: true, value: error }
  }
}

// Conditions that answer alike share one line, so a changed gate shows as a condition moving between outcomes.
function grouped(cells: Readonly<Record<string, string>>): Record<string, string[]> {
  const outcomes: Record<string, string[]> = {}
  for (const [condition, outcome] of Object.entries(cells)) (outcomes[outcome] ??= []).push(condition)
  return outcomes
}

// Real continuations come from failing writes, so each table makes them once.
const marked = (syncOn: boolean) => Object.fromEntries(Object.entries(conditions).map(([name, local]) => [name, { local, remote: syncOn ? history : {} }]))
const gates: Record<"off" | "on", Record<string, Condition>> = { off: { ...marked(false), ...(await unfinished(false)) }, on: { ...marked(true), ...(await unfinished(true)) } }

// A writer learns which continuations are pending from its reads, so each entry runs on a fresh writer and again after a full read.
async function row(run: (writer: Writer) => Promise<unknown>, syncOn: boolean, disposed: boolean): Promise<Record<string, Record<string, string[]>>> {
  const answers: Record<string, Record<string, string[]>> = {}
  for (const warm of disposed ? [false] : [false, true]) {
    const cells: Record<string, string> = {}
    for (const [condition, { local, remote }] of Object.entries(syncOn ? gates.on : gates.off)) {
      const { writer, trace } = writerFor(local, syncOn, {}, remote)
      if (disposed) await writer.dispose()
      if (warm) {
        await writer.readWithdrawnWork(normal)
        trace.push("entry")
      }
      cells[condition] = summary(await answer(() => run(writer)), trace)
    }
    answers[warm ? "after a full read" : "fresh"] = grouped(cells)
  }
  return answers
}

const tables = { off: { syncOn: false, disposed: false }, on: { syncOn: true, disposed: false }, disposed: { syncOn: false, disposed: true } } as const
for (const [table, { syncOn, disposed }] of Object.entries(tables))
  describe(`with sync ${syncOn ? "on" : "off"}${disposed ? " after disposal" : ""}`, () => {
    for (const [entry, run] of Object.entries(entries))
      test(`${entry} answers each access gate as recorded`, async () => {
        expect(await row(run, syncOn, disposed)).toEqual((recorded[table as keyof typeof tables] as Record<string, Record<string, Record<string, string[]>>>)[entry]!)
      })
  })

test("startup readiness answers each access gate as recorded", async () => {
  const cells: Record<string, string> = {}
  for (const [condition, { local }] of Object.entries(gates.off)) {
    const h = harness({ ...seed(), ...local })
    cells[condition] = summary(
      await answer(() => h.owner.ready()),
      h.calls.map(call => stable(call))
    )
  }
  expect(grouped(cells)).toEqual(recorded.ready)
})
