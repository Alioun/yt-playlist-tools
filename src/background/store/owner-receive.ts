import {
  decodeLastAccount,
  LAST_ACCOUNT_KEY,
  CONSENT_VERSION,
  DecodeError,
  decodeDevice,
  decodeDocument,
  decodeFilter,
  decodeSettings,
  decodeSetup,
  decodeSyncState,
  decodeSyncMeta,
  documentKey,
  parseDocumentKey
} from "../../shared/model"
import { pendingSyncJoinKey, readSyncJoinCheckpoint } from "./sync-join-persistence"
import type { JsonValue } from "../../shared/contracts/json"
import { sameSyncJson, type SyncDocumentRecord } from "./sync-write-admission"
import { readSyncInventory } from "./sync-inventory"
import { readSettingsView } from "../../shared/model/settings-view"
import { cleanReceivedSetupRemoval } from "./received-setup-removal"
import { hasExpiryCandidate, planLocalTombstoneExpiry, withoutPushed } from "./tombstone-expiry"
import { receiveDeliberateReset, receivedResetKey, type ReceivedResetResult } from "./sync-reset-receive"
import { type SyncEvent, authority, snapshot, repairedHistory, type Owner } from "./owner-coordinator"
import type { SyncAutomaticResult, SyncReceiveKey, SyncReceiveResult, LocalFilterWriter } from "./local-filter-writer"
import { isJsonObject } from "../../shared/contracts/json"

/** Sync receive: arming sync work, receiving synced documents and tombstones, and a received deliberate reset. */
export function createOwnerReceive(owner: Owner) {
  function arm(notBefore: number, event: SyncEvent | undefined) {
    if (owner.ownerState.writerLifetime.kind !== "active") return
    owner.cancelTicket()
    const time = owner.ownerCommands.flush.flushClock()
    if (!time || !owner.ownerCommands.flush.flushAdmitted(event, time)) return
    const milliseconds = Math.max(0, notBefore - time.mono)
    if (milliseconds > 25000) return
    if (!event) return
    const current = { event, cancel: () => {} }
    owner.ownerState.syncTicket = current
    current.cancel = owner.ownerDeps.syncClock.after(milliseconds, () => {
      void owner.ownerEnqueue(async () => {
        if (owner.ownerState.syncTicket !== current || owner.ownerState.writerLifetime.kind !== "active") return
        owner.ownerState.syncTicket = undefined
        await automatic(current.event, false)
      })
    })
  }

  async function automatic(event: SyncEvent | undefined, followup = true) {
    if (owner.ownerState.writerLifetime.kind !== "active") return
    let result: SyncAutomaticResult
    try {
      if (followup && (event?.kind === "start" || event?.kind === "sync") && owner.ownerDeps.resetReceive) {
        const reset = await receiveResetInLane()
        if (reset.kind !== "ordinary") {
          if (reset.kind === "reset-held") owner.deactivate("stopped")
          if (!owner.ownerDisposed() && !owner.ownerAccess.protocolHeld) owner.ownerDeps.onSyncResult(reset)
          return
        }
      }
      const incoming = followup && (event?.kind === "start" || event?.kind === "sync") ? await receiveIncomingDocuments() : undefined
      if (incoming) result = incoming
      else {
        if (owner.ownerState.writerLifetime.kind !== "active") return
        result = await owner.ownerCommands.flush.flushAttempt(event)
      }
    } catch (error) {
      result = { kind: "rejected", error }
    }
    if (result.kind === "rejected") owner.deactivate("stopped")
    else if (followup && result.kind === "deferred") arm(result.notBefore, event)
    if (result.kind !== "deferred") owner.cancelTicket()
    if (!owner.ownerDisposed() && !owner.ownerAccess.protocolHeld) owner.ownerDeps.onSyncResult(result)
  }

  async function receiveAttempt(key: SyncReceiveKey): Promise<SyncReceiveResult> {
    if (owner.ownerState.claimConfirmation === "unconfirmed") return { kind: "unavailable", reason: "authority" }
    try {
      const result = await receive(key)
      if (result.kind === "local-set-failed" || result.kind === "cleanup-failed" || result.kind === "unconfirmed") owner.deactivate("stopped")
      if (key.kind === "settings" && result.kind === "adopted") owner.ownerEmit({ kind: "settings-changed", source: "sync" }, false)
      if (key.kind === "setup" && result.kind === "adopted") {
        owner.invalidateAccountSession(key.acct)
        owner.ownerEmit({ kind: "setup-changed", source: "sync", acct: key.acct }, false)
      }
      return result
    } catch (error) {
      owner.deactivate("stopped")
      throw error
    }
  }

  async function receiveIncomingDocuments(): Promise<SyncAutomaticResult | undefined> {
    if (owner.ownerState.writerLifetime.kind !== "active") return
    const records = await (owner.ownerAccess.joinHeld ? owner.ownerLocal : owner.guardedLocal).get(null)
    if (owner.retainedHold(records)) return { kind: "unavailable" }
    const checkpoint = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
    if (checkpoint.kind === "valid" && (checkpoint.checkpoint.phase === "outbound" || checkpoint.checkpoint.phase === "choice")) {
      const remote = await owner.ownerCommands.flush.readJoinSync()
      if (isJsonObject(records) && isJsonObject(remote) && (await owner.ownerCommands.flush.signalJoinHistory(records, remote))) return { kind: "unavailable" }
      return checkpoint.checkpoint.phase === "choice" ? { kind: "unavailable" } : undefined
    }
    if (checkpoint.kind !== "absent" && !(checkpoint.kind === "valid" && checkpoint.checkpoint.phase === "off")) return { kind: "unavailable" }
    if (owner.ownerState.writerLifetime.kind !== "active") return
    const ready = authority(records)
    if (ready.kind !== "ready") return { kind: "unavailable" }
    owner.observeOff(ready.device.syncOn)
    if (!ready.device.syncOn) return
    if (owner.retainedHold(records)) return { kind: "unavailable" }
    const targets: SyncReceiveKey[] = []
    const receivable = (name: string) => {
      const key = parseDocumentKey(name)
      return (key?.kind === "settings" || key?.kind === "filter" || key?.kind === "setup") && documentKey(key) === name ? key : undefined
    }
    for (const name of Object.keys(records).sort()) {
      const key = receivable(name)
      if (key) targets.push(key)
    }
    if (targets.length === 0 && isJsonObject(records)) {
      const remote = await owner.ownerCommands.flush.readJoinSync()
      if (isJsonObject(remote) && (await owner.ownerCommands.flush.signalJoinHistory(records, remote))) return { kind: "unavailable" }
    }
    // Filters sort before their Setup, so a Setup that removes or restores its account revisits that account's Filters once.
    const removed = (raw: unknown) => isJsonObject(raw) && raw.deleted === true
    const queue = [...targets]
    // Documents only the synced copy holds come after this browser's own, from the copy those receives just read,
    // so another browser's new setup or filter arrives here without a read of its own (SYNC-06).
    let remoteOnly = false
    for (let index = 0; index < queue.length || !remoteOnly; index++) {
      if (index === queue.length) {
        remoteOnly = true
        const observed = owner.ownerState.observedJoinRemote
        const inventory = observed ? readSyncInventory({ items: Object.entries(observed).map(([key, value]) => ({ key, value })) }) : undefined
        const names = inventory?.kind === "read" ? inventory.documents.filter(entry => entry.result.kind === "value").map(entry => documentKey(entry.key)) : []
        const extra = names
          .filter(name => !Object.hasOwn(records, name))
          .sort()
          .flatMap(name => receivable(name) ?? [])
        targets.push(...extra)
        queue.push(...extra)
        if (index === queue.length) break
      }
      const key = queue[index]!
      if (owner.ownerState.writerLifetime.kind !== "active") return
      const result = await receiveAttempt(key)
      if (key.kind === "setup" && result.kind === "adopted" && (!Object.hasOwn(records, documentKey(key)) || removed(result.received.document) !== removed(records[documentKey(key)]))) {
        queue.push(...targets.filter(target => target.kind === "filter" && target.acct === key.acct))
      }
      if (result.kind === "local-set-failed" || result.kind === "cleanup-failed") return { kind: "rejected", error: result.error }
      if (result.kind === "unconfirmed") return result.cause.kind === "read-failed" ? { kind: "rejected", error: result.cause.error } : { kind: "unavailable" }
      if (owner.ownerState.writerLifetime.kind !== "active") return
      if (result.kind === "unavailable" && (result.reason === "authority" || result.reason === "history")) {
        if (result.reason === "authority") {
          const current = authority(await owner.guardedLocal.get(null))
          if (current.kind === "ready") owner.observeOff(current.device.syncOn)
        }
        return { kind: "unavailable" }
      }
    }
    return await expireTombstones(records)
  }

  // The local turn of G18's expiry. The synced copies go later, in a cleanup opportunity of the outbound attempt.
  async function expireTombstones(pass: Readonly<Record<string, unknown>>): Promise<SyncAutomaticResult | undefined> {
    if (owner.ownerRemoval.kind === "unavailable" || owner.ownerState.writerLifetime.kind !== "active") return
    const time = owner.ownerCommands.flush.flushClock()
    if (!time || !hasExpiryCandidate({ local: pass, wall: time.wall })) return
    const records = await owner.guardedLocal.get(null),
      ready = authority(records)
    if (owner.ownerDisposed() || ready.kind !== "ready" || !ready.device.syncOn || !ready.history || owner.retainedHold(records) || !isJsonObject(records)) return
    const remote = await owner.ownerCommands.flush.readJoinSync()
    if (owner.ownerDisposed() || !isJsonObject(remote)) return
    const plan = planLocalTombstoneExpiry({ local: records, sync: remote, wall: time.wall })
    if (plan.pushed.length === 0) return
    const baseline = snapshot(records),
      remaining = snapshot(records)
    for (const key of plan.documents) delete remaining[documentKey(key)]
    const history = withoutPushed(snapshot(ready.history.raw), plan.pushed)
    try {
      const current = await owner.guardedLocal.get(null),
        latest = await owner.ownerSync.get()
      if (owner.ownerDisposed() || !isJsonObject(current) || !sameSyncJson(baseline, current) || !isJsonObject(latest) || !sameSyncJson(remote, latest)) return { kind: "unavailable" }
      // Documents go before their pushed entries, so a restart in between leaves entries the next pass recognizes and drops.
      if (plan.documents.length > 0) {
        await owner.ownerRemoval.removeLocal(plan.documents.map(key => ({ kind: "document", key })))
        const removed = await owner.guardedLocal.get(null)
        if (owner.ownerDisposed() || !isJsonObject(removed) || !sameSyncJson(remaining, removed)) {
          owner.deactivate("stopped")
          return { kind: "unavailable" }
        }
      }
      await owner.guardedLocal.set({ sync: history })
      const confirmed = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(confirmed) || !sameSyncJson({ ...remaining, sync: history }, confirmed)) {
        owner.deactivate("stopped")
        return { kind: "unavailable" }
      }
    } catch (error) {
      owner.deactivate("stopped")
      return { kind: "rejected", error }
    }
  }

  async function receiveResetInLane(): Promise<ReceivedResetResult> {
    if (owner.ownerState.writerLifetime.kind === "disposed" || owner.ownerAccess.protocolHeld || owner.ownerAccess.pending("import")) return { kind: "reset-held", reason: "authority" }
    owner.ownerAccess.enter("reset")
    try {
      const host = owner.ownerDeps.resetReceive ?? { kind: "unavailable" }
      const reset = await receiveDeliberateReset({
        local: owner.rawLocal,
        host:
          host.kind === "available"
            ? {
                ...host,
                async removeLocal(names) {
                  await owner.assertExternalAuthority()
                  await host.removeLocal(names)
                },
                session: owner.fencedSession(host.session)
              }
            : host,
        remote: () => owner.ownerSync.get(),
        stopped: () => owner.ownerState.writerLifetime.kind === "disposed" || owner.ownerAccess.protocolHeld,
        revoke(accounts) {
          owner.ownerAccess.settle("reset", true)
          owner.cancelTicket()
          owner.ownerState.agreementRevision++
          owner.ownerState.keyExecution?.revoke()
          for (const acct of accounts) owner.invalidateAccountSession(acct)
          owner.autoAddCaptures.clear()
        }
      })
      owner.ownerAccess.settle("reset", Object.hasOwn(await owner.ownerStorage.get([receivedResetKey]), receivedResetKey))
      if (reset.kind === "reset-held" && owner.ownerAccess.pending("reset")) {
        owner.ownerState.initialization = "consent-held"
        owner.revokeViews()
      }
      if (reset.kind === "reset-received" && !owner.ownerAccess.protocolHeld) owner.ownerState.initialization = "ok"
      if (reset.kind === "reset-received") {
        owner.ownerEmit({ kind: "settings-changed", source: "sync" }, false)
        owner.emitView({ kind: "settings-changed", source: "sync" })
        for (const acct of reset.accounts) owner.publishRemoval(acct, "sync")
      }
      return reset
    } finally {
      owner.ownerAccess.leave("reset")
    }
  }

  function sameDocumentValue(key: SyncReceiveKey, before: JsonValue | undefined, after: JsonValue): boolean {
    try {
      if (key.kind === "settings") {
        const left = readSettingsView(before),
          right = readSettingsView(after)
        return left.kind === "value" && right.kind === "value" && owner.sameViewValue(left.settings, right.settings)
      }
      const left = key.kind === "setup" ? decodeDocument(before, decodeSetup) : decodeDocument(before, decodeFilter)
      const right = key.kind === "setup" ? decodeDocument(after, decodeSetup) : decodeDocument(after, decodeFilter)
      if (left.kind === "value" && right.kind === "value") return owner.sameViewValue(left.document.data, right.document.data)
      return (left.kind === "absent" || left.kind === "deleted") && (right.kind === "absent" || right.kind === "deleted")
    } catch {
      return false
    }
  }

  async function receive(key: SyncReceiveKey): Promise<SyncReceiveResult> {
    const unavailable = (reason: Extract<SyncReceiveResult, { kind: "unavailable" }>["reason"]) => ({ kind: "unavailable", reason }) as const
    const name = documentKey(key)
    function context(records: Readonly<Record<string, unknown>>) {
      const ready = authority(records)
      if (owner.ownerState.writerLifetime.kind === "disposed" || ready.kind !== "ready" || !ready.device.syncOn || !ready.history || owner.retainedHold(records)) return unavailable("authority")
      const raw = records[name]
      if (!Object.hasOwn(records, name) || !isJsonObject(raw)) return unavailable("document")
      let document
      try {
        document = key.kind === "settings" ? decodeDocument(raw, decodeSettings) : key.kind === "setup" ? decodeDocument(raw, decodeSetup) : decodeDocument(raw, decodeFilter)
      } catch (error) {
        if (error instanceof DecodeError) return unavailable("document")
        throw error
      }
      if (document.kind !== "value" && document.kind !== "deleted") return unavailable("document")
      const shared = { kind: "ready", device: ready.rawDevice, history: ready.history.raw, joined: ready.history.joined, raw, stamp: document.document, deleted: document.kind === "deleted" } as const
      if (key.kind === "settings") return { ...shared, selection: { kind: "settings" } } as const
      if (key.kind === "setup") return { ...shared, selection: { kind: "setup" } } as const
      const setupName = documentKey({ kind: "setup", acct: key.acct }),
        setup = records[setupName]
      if (!Object.hasOwn(records, setupName) || !isJsonObject(setup)) return unavailable("account-context")
      let removed, kept
      try {
        const supported = decodeDocument(setup, decodeSetup)
        if (supported.kind !== "value" && supported.kind !== "deleted") return unavailable("account-context")
        removed = supported.kind === "deleted"
        kept = supported.kind === "value" && !supported.document.data.autoAdd.some(entry => entry.pl === key.playlist)
      } catch (error) {
        if (error instanceof DecodeError) return unavailable("account-context")
        throw error
      }
      return { ...shared, selection: { kind: "filter", setup, removed, kept } } as const
    }
    function observation(records: Readonly<Record<string, unknown>>, joined: string | null) {
      if (
        records === null ||
        typeof records !== "object" ||
        Array.isArray(records) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(records)) ||
        Reflect.ownKeys(records).some(key => {
          const descriptor = Object.getOwnPropertyDescriptor(records, key)
          return typeof key !== "string" || !descriptor || !("value" in descriptor) || !descriptor.enumerable
        })
      )
        return unavailable("document")
      const metadata = records["s:meta"]
      if (!Object.hasOwn(records, "s:meta") || !isJsonObject(metadata)) return unavailable("history")
      try {
        const meta = decodeSyncMeta(metadata)
        if (meta.v !== 1 || meta.id !== joined || meta.reset === true) return unavailable("history")
      } catch (error) {
        if (error instanceof DecodeError) return unavailable("history")
        throw error
      }
      const items = Object.entries(records).map(([key, value]) => ({ key, value }))
      const inventory = readSyncInventory({ items })
      if (inventory.kind !== "read") return unavailable("document")
      const candidate = inventory.documents.find(entry => entry.baseKey === `s:${name.slice(4)}`)?.result
      if (candidate?.kind === "deleted") return { kind: "ready", metadata, candidate } as const
      if (candidate?.kind !== "value" || candidate.value.kind !== key.kind) return unavailable("document")
      if (candidate.value.kind === "setup") {
        const setup = candidate.value.document.data
        if (!(setup.autoAdd.length > 0 || setup.quickSave !== null || setup.musicSave !== null || setup.gather !== null)) {
          return unavailable("account-context")
        }
      }
      return { kind: "ready", metadata, candidate } as const
    }
    // SYNC-06: a document another browser created has no local copy yet; nor does one whose tombstone expired here (SYNC-12).
    async function receiveNew(records: Readonly<Record<string, unknown>>): Promise<SyncReceiveResult> {
      const ready = authority(records)
      if (owner.ownerState.writerLifetime.kind === "disposed" || ready.kind !== "ready" || !ready.device.syncOn || !ready.history || owner.retainedHold(records) || !isJsonObject(records))
        return unavailable("authority")
      if (key.kind === "settings") return unavailable("document")
      if (key.kind === "filter") {
        // A filter waits for its live setup, which the receive pass takes after it and then revisits the account's filters.
        try {
          if (decodeDocument(records[documentKey({ kind: "setup", acct: key.acct })], decodeSetup).kind !== "value") return unavailable("account-context")
        } catch (error) {
          if (error instanceof DecodeError) return unavailable("account-context")
          throw error
        }
      }
      // A pushed entry with no local copy is a damaged history, not another browser's document.
      if (Object.hasOwn(decodeSyncState(ready.history.raw).pushed, name)) return unavailable("document")
      const joined = ready.history.joined,
        before = snapshot(records)
      const observedRemote = await owner.ownerCommands.flush.readJoinSync()
      const remote = observation(observedRemote, joined)
      if (owner.ownerDisposed()) return unavailable("authority")
      if (remote.kind === "unavailable" && remote.reason === "history" && isJsonObject(observedRemote)) await owner.ownerCommands.flush.signalJoinHistory(records, observedRemote)
      if (remote.kind !== "ready") return remote
      // A synced tombstone agrees with this browser's absence.
      if (remote.candidate.kind !== "value") return { kind: "idle" }
      const adopted = snapshot(remote.candidate.json),
        observedMeta = snapshot(remote.metadata)
      const received: SyncDocumentRecord = { key, name, gen: remote.candidate.value.document.gen, document: adopted }
      const preflight = observation(await owner.ownerSync.get(), joined)
      if (owner.ownerDisposed()) return unavailable("authority")
      if (preflight.kind !== "ready") return preflight
      if (!sameSyncJson(observedMeta, preflight.metadata)) return unavailable("history")
      if (!sameSyncJson(adopted, preflight.candidate.json)) return unavailable("document")
      const latest = await owner.guardedLocal.get(null)
      if (owner.ownerDisposed() || !isJsonObject(latest) || !sameSyncJson(before, latest)) return unavailable("authority")
      const history = repairedHistory(ready.history.raw, [received])
      if (!history) throw new TypeError("Missing incoming acknowledgement")
      try {
        await owner.guardedLocal.set({ [name]: adopted, sync: history })
      } catch (error) {
        return { kind: "local-set-failed", received, error }
      }
      try {
        const after = await owner.guardedLocal.get(null)
        if (owner.ownerDisposed()) return { kind: "unconfirmed", received, cause: { kind: "authority" } }
        if (!isJsonObject(after) || !sameSyncJson(snapshot({ ...before, [name]: adopted, sync: history }), after)) return { kind: "unconfirmed", received, cause: { kind: "readback" } }
      } catch (error) {
        return { kind: "unconfirmed", received, cause: { kind: "read-failed", error } }
      }
      if (key.kind === "filter") owner.emitView({ kind: "filter-changed", source: "sync", acct: key.acct, playlist: key.playlist })
      else owner.emitView({ kind: "setup-changed", source: "sync", acct: key.acct })
      return { kind: "adopted", received }
    }
    const first = await owner.guardedLocal.get(null)
    if (!Object.hasOwn(first, name)) return receiveNew(first)
    const initial = context(first)
    if (initial.kind !== "ready") return initial
    if (initial.deleted && key.kind === "settings") return unavailable("document")
    const removedAccount = initial.selection.kind === "filter" && initial.selection.removed
    // A kept filter's playlist isn't auto-added here, so its tombstone can't leave auto-add running without a filter (SYNC-12, SYNC-14).
    const keptFilter = initial.selection.kind === "filter" && initial.selection.kept
    const baseline = {
      device: snapshot(initial.device),
      history: snapshot(initial.history),
      raw: snapshot(initial.raw),
      selection: initial.selection.kind === "filter" ? ({ kind: "filter", setup: snapshot(initial.selection.setup), removed: removedAccount, kept: keptFilter } as const) : initial.selection
    }
    const sameSelection = (current: typeof initial.selection) =>
      current.kind !== "filter" ? baseline.selection.kind === current.kind : baseline.selection.kind === "filter" && sameSyncJson(current.setup, baseline.selection.setup)
    const unchanged = (current: ReturnType<typeof context>) =>
      current.kind === "ready" &&
      sameSyncJson(current.device, baseline.device) &&
      sameSyncJson(current.history, baseline.history) &&
      sameSelection(current.selection) &&
      sameSyncJson(current.raw, baseline.raw)
    const observedRemote = await owner.ownerCommands.flush.readJoinSync()
    const remote = observation(observedRemote, initial.joined)
    if (remote.kind === "unavailable" && remote.reason === "history" && isJsonObject(observedRemote)) {
      const records = await owner.ownerLocal.get(null)
      if (isJsonObject(records)) await owner.ownerCommands.flush.signalJoinHistory(records, observedRemote)
    }
    if (owner.ownerDisposed()) return unavailable("authority")
    if (remote.kind !== "ready") return remote
    // A removed Setup accepts only its Filters' tombstones. A live Setup takes a tombstone only through account cleanup.
    // A newer live Setup or Filter replaces a local tombstone, so an older edit is all a tombstone keeps out.
    const tombstone = remote.candidate.kind === "deleted"
    if (removedAccount && !tombstone) return unavailable("account-context")
    if (tombstone && (initial.deleted || (!removedAccount && !keptFilter && (key.kind !== "setup" || owner.ownerRemoval.kind === "unavailable")))) return unavailable("document")
    if (sameSyncJson(initial.raw, remote.candidate.json)) return { kind: "idle" }
    const history = decodeSyncState(initial.history)
    if (!Object.hasOwn(history.pushed, name) || history.pushed[name] !== initial.stamp.gen) return unavailable("pending")
    const incoming = remote.candidate.kind === "value" ? remote.candidate.value.document : remote.candidate.document
    // SYNC-11: the newest edit wins, and at the same edit time the larger device ID does, so every browser picks the same one.
    if (incoming.gen === initial.stamp.gen || incoming.at < initial.stamp.at || (incoming.at === initial.stamp.at && incoming.by <= initial.stamp.by)) return unavailable("conflict")
    const metadata = snapshot(remote.metadata)
    const document = snapshot(remote.candidate.json)
    const received: SyncDocumentRecord = { key, name, gen: incoming.gen, document }
    const current = context(await owner.guardedLocal.get(null))
    if (!unchanged(current)) return unavailable("authority")
    const preflight = observation(await owner.ownerSync.get(), initial.joined)
    if (owner.ownerDisposed()) return unavailable("authority")
    if (preflight.kind !== "ready") return preflight
    if (!sameSyncJson(metadata, preflight.metadata)) return unavailable("history")
    if (!sameSyncJson(document, preflight.candidate.json)) return unavailable("document")
    const latestRecords = await owner.guardedLocal.get(null),
      latest = context(latestRecords)
    if (latest.kind !== "ready" || !unchanged(latest)) return unavailable("authority")
    let clearsLastAccount = false
    if (tombstone && key.kind === "setup" && owner.ownerRemoval.kind !== "unavailable") {
      try {
        clearsLastAccount = decodeLastAccount(latestRecords) === key.acct
      } catch (error) {
        if (error instanceof DecodeError) return unavailable("account-context")
        throw error
      }
      const cleanup = await cleanReceivedSetupRemoval(key.acct, {
        host: owner.ownerRemoval,
        accepted: () => owner.invalidateAccountSession(key.acct),
        async current() {
          const records = await owner.guardedLocal.get(null)
          return unchanged(context(records)) ? records : undefined
        }
      })
      if (cleanup.kind === "session-layout") return unavailable("account-context")
      if (cleanup.kind === "rejected") return { kind: "cleanup-failed", received, error: cleanup.error }
      if (cleanup.kind === "unconfirmed") return { kind: "unconfirmed", received, cause: { kind: cleanup.cause } }
    }
    const next = repairedHistory(latest.history, [received])
    if (!next) throw new TypeError("Missing incoming acknowledgement")
    // The tombstone is the commit point, so the last account clears in the same set and a restart before it repeats both.
    try {
      await owner.guardedLocal.set({ ...(clearsLastAccount ? { [LAST_ACCOUNT_KEY]: null } : {}), [name]: document, sync: next })
    } catch (error) {
      return { kind: "local-set-failed", received, error }
    }
    try {
      const records = await owner.guardedLocal.get(null),
        post = context(records)
      if ((post.kind === "unavailable" && post.reason === "authority") || owner.ownerDisposed()) {
        return { kind: "unconfirmed", received, cause: { kind: "authority" } }
      }
      if (post.kind !== "ready" || post.joined !== initial.joined || !sameSyncJson(post.device, baseline.device) || !sameSelection(post.selection)) {
        return { kind: "unconfirmed", received, cause: { kind: post.kind === "ready" || post.reason === "account-context" ? "authority" : "readback" } }
      }
      if (!sameSyncJson(post.raw, document) || !sameSyncJson(post.history, next) || (clearsLastAccount && records[LAST_ACCOUNT_KEY] !== null)) {
        return { kind: "unconfirmed", received, cause: { kind: "readback" } }
      }
      const confirmed = observation(await owner.ownerSync.get(), initial.joined)
      if (owner.ownerDisposed() || (confirmed.kind === "unavailable" && confirmed.reason === "history") || (confirmed.kind === "ready" && !sameSyncJson(metadata, confirmed.metadata))) {
        return { kind: "unconfirmed", received, cause: { kind: "authority" } }
      }
      if (confirmed.kind !== "ready" || !sameSyncJson(document, confirmed.candidate.json)) {
        return { kind: "unconfirmed", received, cause: { kind: "readback" } }
      }
      const changed = !removedAccount && !sameDocumentValue(key, baseline.raw, document)
      if (changed) {
        if (key.kind === "settings") owner.emitView({ kind: "settings-changed", source: "sync" })
        else if (key.kind === "setup") owner.emitView(tombstone ? { kind: "account-removed", source: "sync", acct: key.acct } : { kind: "setup-changed", source: "sync", acct: key.acct })
        else owner.emitView({ kind: "filter-changed", source: "sync", acct: key.acct, playlist: key.playlist })
      }
      return { kind: "adopted", received }
    } catch (error) {
      return { kind: "unconfirmed", received, cause: { kind: "read-failed", error } }
    }
  }
  const writer: Pick<LocalFilterWriter, "receiveSyncReset" | "receiveSyncDocument" | "flushSync" | "startSync"> = {
    receiveSyncReset() {
      if (owner.ownerState.writerLifetime.kind === "disposed") return Promise.resolve({ kind: "reset-held", reason: "disposed" })
      return owner.ownerEnqueue(() => receiveResetInLane())
    },
    receiveSyncDocument(key) {
      if (owner.ownerState.writerLifetime.kind === "disposed") return Promise.reject(new Error("Writer disposed"))
      if (owner.ownerState.initialization !== "ok") return Promise.resolve({ kind: "unavailable", reason: "authority" })
      if (owner.ownerState.claimConfirmation === "unconfirmed") return Promise.resolve({ kind: "unavailable", reason: "authority" })
      return owner.ownerEnqueue(() => receiveAttempt(key))
    },
    flushSync() {
      if (owner.ownerState.writerLifetime.kind === "disposed") return Promise.reject(new Error("Writer disposed"))
      if (owner.ownerState.initialization !== "ok" && owner.ownerState.initialization !== "pending-join") return Promise.resolve({ kind: "unavailable" })
      if (owner.ownerState.claimConfirmation === "unconfirmed") return Promise.resolve({ kind: "unavailable" })
      const event = owner.ownerCommands.flush.ingress("manual")
      return owner.ownerEnqueue(() => owner.ownerCommands.flush.flushAttempt(event))
    },
    startSync() {
      if (owner.ownerState.writerLifetime.kind === "disposed") return Promise.reject(new Error("Writer disposed"))
      if (owner.ownerState.initialization !== "ok" && owner.ownerState.initialization !== "pending-join") return Promise.resolve()
      if (owner.ownerState.claimConfirmation === "unconfirmed") return Promise.resolve()
      const event = owner.ownerCommands.flush.ingress("start")
      return owner.ownerEnqueue(async () => {
        if (owner.ownerState.claimConfirmation === "unconfirmed" || owner.ownerState.writerLifetime.kind === "stopped" || owner.ownerState.writerLifetime.kind === "disposed") return
        let ready
        try {
          const records = await (owner.ownerAccess.joinHeld ? owner.ownerLocal : owner.guardedLocal).get(null)
          if (owner.ownerDisposed()) return
          const checkpoint = readSyncJoinCheckpoint(records[pendingSyncJoinKey])
          const observingJoin = checkpoint.kind === "valid" && (checkpoint.checkpoint.phase === "outbound" || checkpoint.checkpoint.phase === "choice")
          ready = authority(records)
          if (observingJoin && isJsonObject(records.device) && decodeDevice(records.device).syncOn && decodeDevice(records.device).consent?.v === CONSENT_VERSION)
            ready = { kind: "ready", device: decodeDevice(records.device), rawDevice: records.device, history: undefined }
          if (ready.kind === "ready") {
            owner.observeOff(ready.device.syncOn)
            if (owner.retainedHold(records)) {
              if (!owner.ownerDisposed() && !owner.ownerAccess.protocolHeld) owner.ownerDeps.onSyncResult({ kind: "unavailable" })
              return
            }
            if (ready.device.syncOn && owner.ownerState.writerLifetime.kind === "inactive") {
              const unsubscribe = owner.ownerSync.subscribe(() => {
                if (owner.ownerState.claimConfirmation === "unconfirmed" || owner.ownerState.writerLifetime.kind !== "active") return
                const incoming = owner.ownerCommands.flush.ingress("sync")
                void owner.ownerEnqueue(() => automatic(incoming))
              })
              if (owner.joinDeps.stopped()) {
                unsubscribe()
                return
              }
              owner.ownerState.writerLifetime = { kind: "active", unsubscribe }
            }
          }
        } catch (error) {
          owner.deactivate("stopped")
          if (!owner.ownerDisposed() && !owner.ownerAccess.protocolHeld) owner.ownerDeps.onSyncResult({ kind: "rejected", error })
          return
        }
        if (ready.kind !== "ready") {
          if (!owner.ownerDisposed() && !owner.ownerAccess.protocolHeld) owner.ownerDeps.onSyncResult({ kind: "unavailable" })
          return
        }
        if (ready.device.syncOn) await automatic(event)
      })
    }
  }
  return { armReceive: arm, receiveResetInLane, sameDocumentValue, writer }
}
