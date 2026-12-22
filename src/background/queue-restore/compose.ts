import { siteBundles } from "../../shared/features/registration"
import type { Platform } from "../../shared/platform"
import type { NativeBrowser } from "../adapters/browser"
import { consentDeviceKeys, readConsentDevice } from "../store/consent-withdrawal"
import { createQueueRestoration, type QueuePorts } from "./restore"

/** Only the follow-up release supplies this mount. The 2.0 entrypoint has no queue recovery permissions or listeners. */
export function mountQueueRestoration(player: Pick<QueuePorts, "context" | "inspect" | "capability">) {
  return (native: NativeBrowser, platform: Platform, consented: () => boolean) => {
    let access = false,
      checked = false,
      disposed = false,
      revision = 0
    const queues = createQueueRestoration({
      ...player,
      local: native.storage.local,
      session: native.storage.session,
      browser: platform.browser,
      now: Date.now,
      allowed: () => !disposed && checked && access && consented()
    })
    async function check() {
      const started = ++revision
      const granted = await native.permissions.contains({ origins: [siteBundles.www.match] }).catch(() => false)
      if (started === revision) access = granted
    }
    function changed() {
      access = false
      queues.stop()
      void check()
    }
    native.permissions.onAdded.addListener(changed)
    native.permissions.onRemoved.addListener(changed)
    async function recoverWithdrawal() {
      const consent = readConsentDevice(await native.storage.local.get([...consentDeviceKeys]))
      if (consent.kind === "supported" && (consent.control?.state.kind === "withdrawing" || consent.control?.state.kind === "withdrawn")) await queues.disable()
      checked = true
    }
    const ready = Promise.all([check(), recoverWithdrawal()]).then(
      () => {},
      () => queues.stop()
    )
    return {
      ...queues,
      ready,
      async dispose() {
        disposed = true
        native.permissions.onAdded.removeListener(changed)
        native.permissions.onRemoved.removeListener(changed)
        queues.stop()
        await queues.drain()
      }
    }
  }
}
export type QueueMount = ReturnType<typeof mountQueueRestoration>
