import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"
import { definePageFeature } from "$core"
import { cardMenuFeature } from "../site/features/card-menu/card-menu"

export default defineUnlistedScript(() =>
  definePageFeature("feature-card-menu", "www", cardMenuFeature, core => ({ document: core.document, items: core.items, page: core.page, health: core.health, notices: core.notices }))
)
