import { osOf } from "../../../shared/keys/policy"
import type { TabAsks } from "../../core/asks"
import type { SiteCore } from "../../core/core"
import type { Scope } from "../../core/scope"
import { loadPopovers } from "../../popovers/loader"
import { musicPickerAnchor } from "../../popovers/types"
import type { Feedback } from "../feedback"
import { createMusicQuick } from "./quick"

const viewWaitMs = 5_000

function viewReady(link: SiteCore<"music">["link"], scope: Scope): Promise<boolean> {
  if (link.view) return Promise.resolve(true)
  return new Promise(resolve => {
    let stop = () => {}
    const timer = scope.timeout(() => { stop(); resolve(false) }, viewWaitMs)
    stop = link.onView(view => { if (!view) return; timer(); stop(); resolve(true) })
  })
}

export function installMusic(core: SiteCore<"music">, scope: Scope, feedback: () => Feedback | null) {
  const { root, document, page, items, actions, health, i18n, link, notices } = core
  const timer = (ms: number, done: () => void) => scope.timeout(done, ms)
  const quick = createMusicQuick({
    owner: root, document, page, items, actions, health, i18n, view: () => link.view, feedback,
    popovers: () => loadPopovers(actions.need, timer), location: window.location, notices, os: osOf(navigator.platform)
  })
  const ask: NonNullable<TabAsks["music"]> = async payload => {
    // A tab the background has just injected may still be meeting its page half and its view.
    await page.hello
    if (!await viewReady(link, scope)) return { kind: "failed", text: null }
    const found = await quick.playing(payload.action)
    const answer = found.kind === "target"
      ? await quick.act(payload.action, found.target, { opener: "any-tab-keys", feedback: payload.feedback, by: "key", anyTab: true })
      : found
    return { kind: answer.kind === "done" || answer.kind === "already" ? "done" : "failed", text: answer.text }
  }
  return { quick, ask, anchor: musicPickerAnchor }
}
