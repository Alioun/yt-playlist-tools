import namespaces from "virtual:page-link-svelte"
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import * as lib from "../site/kit"
import { installMusic } from "../site/kit/music/install"
import { startKit } from "../site/kit/start"

export default defineUnlistedScript(() => {
  startKit("music", namespaces, lib, { music: installMusic })
})
