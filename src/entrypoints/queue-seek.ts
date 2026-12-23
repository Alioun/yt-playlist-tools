import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { coreFor, pageGlobal } from "$core"
import { pausedQueueSeek } from "../site/core/queue-seek"

export default defineUnlistedScript(() => {
  const core = coreFor("www")
  const global = pageGlobal()
  if (!core || global.queueSeek) return
  global.queueSeek = pausedQueueSeek(core.document)
  global.loaded.set("queue-seek", core.build)
  core.root.add(() => {
    global.queueSeek?.stop()
    delete global.queueSeek
  })
})
