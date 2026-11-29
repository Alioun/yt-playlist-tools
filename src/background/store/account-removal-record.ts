import {
  CONSENT_VERSION,
  DOCUMENT_VERSION,
  DecodeError,
  decodeDocument,
  decodeFilter,
  decodeSetup,
  documentKey,
  isAccountKey,
  isPlaylistId,
  PROGRESS_SHARDS,
  type AccountKey,
  type Device,
  type DocumentKey,
  type Tombstone
} from "../../shared/model"
import { isJsonValue, type JsonObject } from "../../shared/contracts/json"
import { sameSyncJson } from "./sync-write-admission"

export type AccountDocumentKey = Extract<DocumentKey, { kind: "setup" | "filter" }>

export const removalProgressShards = PROGRESS_SHARDS
export const pendingAccountRemovalKey = "pending:account-removal"

export type Before<K extends AccountDocumentKey> = { readonly key: K; readonly before: JsonObject }
type After<K extends AccountDocumentKey> = Before<K> & { readonly after: JsonObject & Tombstone }
type SetupKey = Extract<AccountDocumentKey, { kind: "setup" }>
export type FilterKey = Extract<AccountDocumentKey, { kind: "filter" }>
export type BeforeDocuments = readonly [Before<SetupKey>, ...Before<FilterKey>[]]
type AfterDocuments = readonly [After<SetupKey>, ...After<FilterKey>[]]
type RemovalIdentity = { readonly v: 1; readonly kind: "account-remove"; readonly acct: AccountKey; readonly deviceId: string; readonly consent: NonNullable<Device["consent"]> }
export type PendingAccountRemoval = RemovalIdentity &
  ({ readonly mode: "local"; readonly documents: BeforeDocuments } | { readonly mode: "synced"; readonly joined: string; readonly documents: AfterDocuments })

function object(raw: unknown): raw is JsonObject {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) && isJsonValue(raw)
}

function accountDocumentKey(raw: unknown): AccountDocumentKey | undefined {
  if (!object(raw) || !isAccountKey(raw.acct)) return
  if (raw.kind === "setup" && Object.keys(raw).length === 2) return { kind: "setup", acct: raw.acct }
  if (raw.kind === "filter" && isPlaylistId(raw.playlist) && Object.keys(raw).length === 3) return { kind: "filter", acct: raw.acct, playlist: raw.playlist }
}

function supported(key: AccountDocumentKey, raw: JsonObject) {
  return key.kind === "setup" ? decodeDocument(raw, decodeSetup) : decodeDocument(raw, decodeFilter)
}

export function parsePendingAccountRemoval(raw: unknown): { readonly record: PendingAccountRemoval; readonly raw: JsonObject } | undefined {
  if (
    !object(raw) ||
    raw.v !== 1 ||
    raw.kind !== "account-remove" ||
    !isAccountKey(raw.acct) ||
    typeof raw.deviceId !== "string" ||
    raw.deviceId.length === 0 ||
    !object(raw.consent) ||
    raw.consent.v !== CONSENT_VERSION ||
    typeof raw.consent.at !== "number" ||
    !Number.isSafeInteger(raw.consent.at) ||
    raw.consent.at < 0 ||
    !Array.isArray(raw.documents) ||
    raw.documents.length === 0 ||
    (raw.mode !== "local" && raw.mode !== "synced") ||
    (raw.mode === "local" ? Object.hasOwn(raw, "joined") : typeof raw.joined !== "string" || raw.joined.length === 0)
  )
    return
  const before: Before<FilterKey>[] = [],
    after: After<FilterKey>[] = [],
    names = new Set<string>(),
    generations = new Set<string>()
  let firstBefore: Before<SetupKey> | undefined, firstAfter: After<SetupKey> | undefined
  try {
    for (const [index, member] of raw.documents.entries()) {
      if (!object(member) || !object(member.key) || !object(member.before) || Object.keys(member).some(key => !["key", "before", ...(raw.mode === "synced" ? ["after"] : [])].includes(key))) return
      const key = accountDocumentKey(member.key)
      if (!key || key.acct !== raw.acct || !sameSyncJson(key, member.key) || (index === 0 ? key.kind !== "setup" : key.kind !== "filter")) return
      const name = documentKey(key),
        decoded = supported(key, member.before)
      if (names.has(name) || (decoded.kind !== "value" && (index === 0 || decoded.kind !== "deleted"))) return
      names.add(name)
      if (key.kind === "setup") firstBefore = { key, before: member.before }
      else before.push({ key, before: member.before })
      if (raw.mode === "local") continue
      if (!object(member.after)) return
      const tombstone = supported(key, member.after)
      if (
        tombstone.kind !== "deleted" ||
        Object.hasOwn(member.after, "data") ||
        tombstone.document.by !== raw.deviceId ||
        tombstone.document.gen === member.before.gen ||
        generations.has(tombstone.document.gen)
      )
        return
      generations.add(tombstone.document.gen)
      const expected: JsonObject = { ...member.before, v: DOCUMENT_VERSION, gen: tombstone.document.gen, at: tombstone.document.at, by: raw.deviceId, deleted: true }
      delete expected.data
      if (!sameSyncJson(expected, member.after)) return
      const fixed: JsonObject & Tombstone = { ...member.after, ...tombstone.document }
      if (key.kind === "setup") firstAfter = { key, before: member.before, after: fixed }
      else after.push({ key, before: member.before, after: fixed })
    }
  } catch (error) {
    if (error instanceof DecodeError || error instanceof TypeError) return
    throw error
  }
  const identity: RemovalIdentity = { v: 1, kind: "account-remove", acct: raw.acct, deviceId: raw.deviceId, consent: { v: raw.consent.v, at: raw.consent.at } }
  if (raw.mode === "local" && firstBefore) return { record: { ...identity, mode: "local", documents: [firstBefore, ...before] }, raw }
  if (raw.mode === "synced" && typeof raw.joined === "string" && firstAfter) return { record: { ...identity, mode: "synced", joined: raw.joined, documents: [firstAfter, ...after] }, raw }
}
