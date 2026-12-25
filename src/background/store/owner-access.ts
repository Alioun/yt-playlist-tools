import { parseConsentJobs } from "./consent-jobs"
import { featureProgressPending } from "./feature-settings-progress"
import { keySettingsPending } from "./key-settings-progress"
import { readSettingsImport, settingsImportKey } from "./settings-import-persistence"
import { receivedResetKey } from "./sync-reset-receive"

/** A continuation the store records as unfinished: key settings cleanup, feature progress cleanup, a received reset, or a settings import. */
export type Continuation = "key" | "feature" | "reset" | "import"

// In the order the owner reports them.
const refusals: Readonly<Record<Continuation, string>> = {
  key: "Key settings cleanup is pending",
  feature: "Feature progress cleanup is pending",
  reset: "Deliberate reset continuation is pending",
  import: "Settings import continuation is pending"
}

/**
 * What the store owner may touch right now. Its facts hold together: the records can carry several pending continuations,
 * a consent protocol hold leaves them pending, and one execution can run inside another, as a key settings execution
 * that finishes a pending account removal runs the pending import. Each fact therefore stays its own field.
 */
export type OwnerAccess = ReturnType<typeof createOwnerAccess>

export function createOwnerAccess() {
  const pending = new Set<Continuation>()
  // "recovery" is the retained authority recovery, which alone may extend canonical evidence.
  const running = new Set<Continuation | "recovery">()
  const settle = (kind: Continuation, unfinished: boolean) => (unfinished ? pending.add(kind) : pending.delete(kind))
  const blocking = (): Continuation | undefined => (Object.keys(refusals) as Continuation[]).find(kind => pending.has(kind) && !running.has(kind))
  return {
    /** The first read that finds consent records classifies their protocol once. */
    protocolClassified: false,
    /** The records carry a consent protocol this owner cannot run, so it holds every read and write until a received reset releases it. */
    protocolHeld: false,
    /** A sync join checkpoint is unfinished. */
    joinHeld: false,
    /** Reads which continuations the records leave unfinished. */
    recognize(records: Readonly<Record<string, unknown>>) {
      settle("key", keySettingsPending(records))
      settle("feature", featureProgressPending(records))
      settle("reset", Object.hasOwn(records, receivedResetKey))
      const marker = readSettingsImport(records[settingsImportKey])
      const ledger = parseConsentJobs(records["consent:jobs"])
      settle(
        "import",
        marker.kind === "valid" ||
          marker.kind === "invalid" ||
          marker.kind === "newer-version" ||
          (marker.kind === "retired" &&
            !ledger?.jobs.some(job => job.identity.operation.kind === "settings-import" && job.identity.occurrence === marker.receipt.occurrence && job.permission.kind === "done")) ||
          !!ledger?.jobs.some(job => job.identity.operation.kind === "settings-import" && job.permission.kind !== "done")
      )
    },
    settle,
    /** Whether any of these continuations is unfinished, or any at all when none is named. */
    pending: (...kinds: Continuation[]) => (kinds.length ? kinds.some(kind => pending.has(kind)) : pending.size > 0),
    /** The first unfinished continuation whose own execution is not running. */
    blocking,
    /** Throws when an unfinished continuation still waits for its own execution. */
    refuse() {
      const kind = blocking()
      if (kind) throw new Error(refusals[kind])
    },
    enter: (kind: Continuation | "recovery") => running.add(kind),
    leave: (kind: Continuation | "recovery") => running.delete(kind),
    running: (kind: Continuation | "recovery") => running.has(kind)
  }
}
