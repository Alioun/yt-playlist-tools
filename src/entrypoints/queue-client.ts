import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { createQueueClient } from "../site/core/playing-queue"
import { playingActions } from "../site/features/queue-button/playing"
import { coreFor, pageGlobal } from "$core"

export default defineUnlistedScript(() => {
  const core = coreFor("www")
  if (!core) return
  core.attachQueue(createQueueClient)
  const global = pageGlobal()
  global.queueActions = playingActions
  global.loaded.set("queue-client", core.build)
})
