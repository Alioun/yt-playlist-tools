import type { Site } from "../../shared/contracts"
import { siteFeedbackText, Scope } from "$core"
import type { AnySiteCore } from "../core/core"
import { tabAsks } from "../core/asks"
import type { installMusic } from "./music/install"
import type { MusicQuick } from "./music/quick"
import { toasterNoticePresenter } from "./feedback/notice"
import { createFeedbackSession } from "./feedback/session"
import type { createOverlayKit, OverlayKit } from "./overlay"
import { svelteScopeMount } from "./scope-mount"

export type Kit = {
  readonly site: Site
  /** The core this kit attached to. A newer build's core gets its own kit (ARC-MAN-17). */
  readonly core: AnySiteCore
  readonly feedback: ReturnType<typeof createFeedbackSession>
  readonly overlay: OverlayKit | null
  readonly lib: typeof import("./index")
  /** YouTube Music's quick actions, which only `kit-music.js` carries. */
  readonly music: MusicQuick | null
}

const ignore = () => {}
export type KitParts = { readonly music?: typeof installMusic; readonly overlay?: typeof createOverlayKit }

/** One kit per page (06 §6.4.2): the toaster, the moving overlay and Svelte mounting for feature scopes. */
export function installKit(core: AnySiteCore, lib: typeof import("./index"), { music: installMusic, overlay: makeOverlay }: KitParts): Kit {
  const { document, i18n, keys, root, site, link } = core
  const labels = siteFeedbackText(i18n)
  const view = link.view
  const feedback = createFeedbackSession({
    owner: root, document, keys, site, i18n,
    labels: { actions: labels.actions, nothingToUndo: labels.nothingToUndo },
    initial: { undoKey: view?.undoKey ?? null, features: view?.features ?? [] },
    now: () => performance.now(), onError: ignore, onCosmetic: ignore
  })
  root.add(link.onView(next => { if (next) feedback.update({ undoKey: next.undoKey, features: next.features }) }))
  const overlay = makeOverlay?.({ owner: root, document, onError: ignore }) ?? null
  const own = new Scope({ document, onError: ignore })
  root.add(() => own.dispose())
  const toaster = feedback.use(own)?.toaster
  const session = () => feedback.use(root)
  const music = core.site === "music" ? installMusic?.(core, own, session) : undefined
  const asks = tabAsks({ document, actions: core.actions, i18n, feedback: session, anchor: music?.anchor })
  core.attachKit({
    mount: svelteScopeMount(ignore),
    asks: music ? { ...asks, music: music.ask } : asks,
    notices: toaster ? toasterNoticePresenter({ source: toaster, scope: own, document }) : { present: () => ignore }
  })
  return { site, core, feedback, overlay, lib, music: music?.quick ?? null }
}
