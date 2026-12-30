import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import * as lib from "../site/kit"
import { startKit } from "../site/kit/start"
import { createOverlayKit } from "../site/kit/overlay"

export default defineUnlistedScript(() => {
  startKit("www", lib, { overlay: createOverlayKit })
})
