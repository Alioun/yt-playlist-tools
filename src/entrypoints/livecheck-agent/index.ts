import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { startAgent } from "../../livecheck/agent"
import { platform } from "../../shared/platform"

// `build/livecheck.ts` builds this entry in the live-check mode alone.
export default defineUnlistedScript(() => {
  if (platform.mode === "livecheck") startAgent(window, document, platform.browser)
})
