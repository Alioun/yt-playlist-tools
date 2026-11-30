import type { Plugin } from "vite"
import type { WxtHooks } from "wxt"

/**
 * Property names that only the local filter writer's owner modules use: members of the coordinator, fields of its
 * `ownerState` and the commands the modules export to each other. The background build shortens them like local
 * names. No storage record, message or page-world object carries them, and tests/guards/owner-properties.test.ts
 * keeps it that way.
 */
export const ownerProperties = [
  // coordinator members
  "ownerState",
  "ownerAccess",
  "canonicalCurrent",
  "assertExternalAuthority",
  "rawLocal",
  "retainedHold",
  "agreementCreation",
  "agreementReviews",
  "fencedSession",
  "removalPort",
  "joinDeps",
  "removalLocal",
  "sessionAccounts",
  "sessionRevisionView",
  "autoAddCaptures",
  "autoAddCurrent",
  "invalidateAccountSession",
  "mutationPace",
  "removalDependencies",
  "importExecution",
  "importTask",
  "resumeImportInLane",
  "publishRemoval",
  "guardedLocal",
  "emitSettings",
  "revokeViews",
  "sameViewValue",
  "emitView",
  "cancelTicket",
  "deactivate",
  "observeOff",
  "removalOrigin",
  "agreementJson",
  "agreementSame",
  "agreementBarrier",
  "ownerDeps",
  "ownerStartup",
  "ownerCommands",
  "ownerDisposed",
  "ownerStorage",
  "ownerSync",
  "ownerLocal",
  "ownerRemoval",
  "ownerSession",
  "ownerJoin",
  "settingsListeners",
  "ownerViewListeners",
  "ownerEnqueue",
  "ownerEmit",
  // ownerState fields
  "keyExecution",
  "agreementRevision",
  "joinRemoteRevision",
  "observedJoinRemote",
  "retainedController",
  "agreementContext",
  "initialization",
  "interimResult",
  "claimConfirmation",
  "removalChecked",
  "sessionRevision",
  "quietUntil",
  "observedGate",
  "writerLifetime",
  "canonicalOwner",
  "syncTicket",
  "ownerEpoch",
  // module commands
  "noticeUnavailable",
  "setupUnavailable",
  "observeAgreement",
  "retainedOriginal",
  "ownedCapabilities",
  "releaseCapabilities",
  "heldAgreement",
  "ingress",
  "signalJoinHistory",
  "readJoinSync",
  "joinOutcome",
  "publishJoinCompletion",
  "cancelJoinPreparations",
  "beginJoin",
  "validateJoinCapture",
  "acceptJoin",
  "receiveResetInLane",
  "sameDocumentValue",
  "runAccountRemoval",
  "completePendingRemoval",
  "removalUnavailable",
  "flushClock",
  "flushAdmitted",
  "flushAttempt",
  "armReceive"
]

export const ownerModule = /(?:^|\/)src\/background\/store\/(?:owner-[a-z-]+|local-filter-writer)\.ts(?:\?|$)/
const anyOwnerProperty = new RegExp(`\\b(?:${ownerProperties.join("|")})\\b`)

/** The guard reads src only, so this check covers the packages the background bundles. */
const ownerPropertiesStayInOwner = (): Plugin => ({
  name: "perchling:owner-properties",
  enforce: "post",
  transform(code, id) {
    const name = ownerModule.test(id) ? undefined : anyOwnerProperty.exec(code)?.[0]
    if (name) this.error(`${id} uses "${name}", which the background build renames as an owner property (build/owner-properties.ts)`)
  }
})

export const mangleOwnerProperties: WxtHooks["vite:build:extendConfig"] = (entries, config) => {
  const [background, ...others] = entries
  if (background?.name !== "background" || others.length || config.build?.minify === false) return
  config.plugins = [...(config.plugins ?? []), ownerPropertiesStayInOwner()]
  config.build ??= {}
  const rolldown = (config.build.rolldownOptions ??= {})
  const output = (rolldown.output ??= {})
  if (Array.isArray(output)) throw Error("mangleOwnerProperties: expected one output")
  // Vite passes `minify: true` for an IIFE library build. This keeps those defaults and adds the property names.
  output.minify = { compress: true, mangle: true, codegen: true, mangleProps: { include: new RegExp(`^(?:${ownerProperties.join("|")})$`) } }
}
