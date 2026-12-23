import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { queueButtonText } from "../shared/copy"
import { definePageFeature } from "../site/feature"
import { queueButton } from "../site/features/queue-button"
import { loadPopovers } from "../site/popovers/loader"

// oxfmt-ignore
export default defineUnlistedScript(() => definePageFeature("feature-queue-button", "www", queueButton, (core, kit) => {
  if (!kit?.overlay) throw new Error("The queue button needs the overlay kit")
  const timer = (ms: number, done: () => void) => { const id = setTimeout(done, ms); return () => clearTimeout(id) }
  const playing = core.playingQueue && { client: core.playingQueue, i18n: core.i18n, popovers: () => loadPopovers(core.actions.need, timer) }
  return { ...(playing ? { playing } : {}), document: core.document, items: core.items, page: core.page,
    feedback: kit.feedback, overlay: kit.overlay, text: queueButtonText(core.i18n), health: core.health, notices: core.notices }
}))
