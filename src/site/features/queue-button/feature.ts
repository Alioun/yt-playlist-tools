import { playingActions, type PlayingServices, type Selection } from "./playing"
import type { SiteHealth } from "../../core/health"
import type { JobOf } from "../../../shared/contracts"
import type { QueueButtonText, QueueButtonToast } from "../../../shared/copy"
import type { ToastPlan } from "../../../shared/rules/outcomes"
import { toastPlan } from "$kit"
import type { FeatureContext, FeatureDefinition, SiteView } from "../../core/feature-host"
import type { WwwItems, WwwItemTarget, WwwPointed } from "../../core/items-www"
import type { PageLink } from "../../core/page-link"
import type { Dispose, Scope } from "../../core/scope"
import type { Feedback } from "../../kit/feedback"
import type { OverlayKit } from "../../kit/overlay"
import type { ToastContent, ToastHandle } from "../../kit/toaster/types"
import type { ThumbnailCorner } from "../../../shared/model/validation"
import { endCardAt, endCardOf, queuePanel, type EndCard } from "./end-cards"
import { glyph } from "./glyphs"
import { busy, failedForMs, idle, outcomeOf, pageOutcomes, settled, toastOf, visuals, type QueueEntry, type QueueOutcome } from "./model"

export interface QueueNotices {
  wouldAct(feature: "queue-button"): void
}
export type QueueButtonServices = {
  readonly playing?: PlayingServices
  readonly health?: Pick<SiteHealth, "anchorPresent" | "recheck">
  readonly document: Document
  readonly items: Pick<WwwItems, "track" | "readPointed" | "recognise">
  readonly page: Pick<PageLink, "run" | "watch" | "onState">
  readonly feedback: { use(owner: Scope): Feedback | null }
  readonly overlay: Pick<OverlayKit, "use">
  readonly text: QueueButtonText
  readonly notices: QueueNotices
}
type Authority = { readonly feedback: boolean; readonly working: boolean; readonly corner: ThumbnailCorner }
type Shown =
  | { readonly kind: "item"; readonly target: WwwItemTarget; readonly link: HTMLElement; readonly checks: Dispose[] }
  | { readonly kind: "end-card"; readonly card: EndCard; readonly checks: Dispose[] }

export const nativeQueue = "[aria-label='Add to queue' i], [title='Add to queue' i], [data-tooltip-target-id='add-to-queue'], ytd-thumbnail-overlay-toggle-button-renderer + ytd-thumbnail-overlay-toggle-button-renderer"
export const recheckAfterMs = [150, 900] as const
const thumbnails = "a#thumbnail, a.yt-lockup-view-model__content-image, a.ytLockupViewModelContentImage, a.ytd-thumbnail"
const titles = "#video-title, #video-title-link, .ytLockupMetadataViewModelTitle, .yt-lockup-metadata-view-model__title, h3"
const players = "#movie_player, #shorts-player, ytd-player, ytd-miniplayer, .html5-video-player"
const tones = { added: "confirmation", unconfirmed: "hint", failed: "failure" } as const satisfies Record<QueueButtonToast, ToastPlan["tone"]>
const nothing: Dispose = () => {}
const fail = (message: string): never => { throw new Error(message) }

function authority(view: SiteView<"www"> | null): Authority | null {
  const feature = view?.features.find(entry => entry.id === "queue-button")
  if (!view || !feature || feature.id !== "queue-button") return null
  const status = view.statuses.find(entry => entry.feature === "queue-button")
  return { feedback: feature.options.feedback, working: status?.state !== "not-working", corner: feature.options.corner }
}
function supported(pointed: WwwPointed): WwwItemTarget | null {
  if (pointed.kind !== "pointed-item") return null
  const target = pointed.target
  if (target.family === "shorts" || target.identity.kind !== "video") return null
  // A row of YouTube's queue panel is already queued. A playlist's panel keeps the button.
  return target.family === "playlist-panel" && target.element.closest(queuePanel) ? null : target
}
function sameItem(a: WwwItemTarget, b: WwwItemTarget): boolean {
  return a.element === b.element && a.family === b.family && a.identity.videoId === b.identity.videoId &&
    a.identity.kind === b.identity.kind && a.identity.signature === b.identity.signature
}
function thumbnailOf(target: WwwItemTarget): HTMLElement | null {
  const realm = target.element.ownerDocument.defaultView
  if (!realm) return null
  for (const link of target.element.querySelectorAll(thumbnails)) {
    if (link.closest(players) || !(link instanceof realm.HTMLElement)) continue
    const href = link.getAttribute("href")
    if (href === null) continue
    try {
      const url = new URL(href, "https://www.youtube.com/")
      if (url.pathname === "/watch" && url.searchParams.get("v") === target.identity.videoId) return link
    } catch { continue }
  }
  return null
}
function titleOf(target: WwwItemTarget): string | undefined {
  return target.element.querySelector(titles)?.textContent?.trim() || undefined
}
const videoOf = (value: Shown) => value.kind === "item" ? value.target.identity.videoId : value.card.videoId
function hasNativeQueue(element: Element): boolean {
  return element.querySelector(nativeQueue) !== null || element.querySelectorAll("yt-thumbnail-hover-overlay-toggle-actions-view-model button").length > 1
}
function start(context: FeatureContext<"www", QueueButtonServices>): void {
  const { scope, view, document, items, page, overlay, text, notices } = context
  const lease = overlay.use(scope, "queue") ?? fail("Queue overlay slot is unavailable")
  items.track(scope)
  const outcomes = pageOutcomes()
  const playing = context.playing && playingActions(scope, context.playing, () => context.feedback.use(scope), () => authority(view.read())?.feedback === true, () => render())
  const label = (state: keyof typeof visuals) => context.playing && state === "idle" ? context.playing.i18n.message("playingQueue_add") : text.label(visuals[state].label)
  const button = document.createElement("button")
  button.type = "button"
  button.className = "button"
  lease.slot.append(button)
  let shown: Shown | null = null
  let noticed = false

  function conceal() {
    const current = shown
    shown = null
    if (current) for (const cancel of current.checks) cancel()
    lease.hideTooltip()
    lease.place(null)
  }
  function current(): Shown | null {
    const value = shown
    if (!value) return null
    if (value.kind === "end-card") {
      const fresh = endCardAt(value.card.link, document)
      if (!fresh || fresh.link !== value.card.link || fresh.videoId !== value.card.videoId) { conceal(); return null }
      return value
    }
    const fresh = value.target.element.isConnected ? supported(items.recognise(value.target.element)) : null
    if (!fresh || !sameItem(fresh, value.target) || !value.link.isConnected) { conceal(); return null }
    return value
  }
  function render(expected = shown) {
    if (shown !== expected) return
    const value = current()
    if (!value) return
    const allowed = authority(view.read())
    if (!allowed?.working) { conceal(); return }
    const state = playing?.busy(videoOf(value)) ? "busy" : outcomes.read(videoOf(value)).kind
    const visual = visuals[state]
    const coveredByNative = value.kind === "item" && (playing || visual.sends) && hasNativeQueue(value.target.element)
    const link = value.kind === "item" ? value.link : value.card.link
    const corner = playing && coveredByNative && allowed.corner === "top-right" ? "top-left" : allowed.corner
    lease.place(coveredByNative && !playing ? null : { kind: "thumbnail", link, corner })
    button.setAttribute("aria-label", label(state))
    button.setAttribute("aria-disabled", String(!visual.sends))
    // Card mutations re-render mid-press. Replacing the pressed glyph then makes the browser drop the click.
    if (button.dataset.state === state) return
    button.dataset.state = state
    button.replaceChildren(glyph(document, visual.glyph))
  }
  function show(target: WwwItemTarget) {
    conceal()
    const link = thumbnailOf(target)
    if (!link) return
    const value: Shown = { kind: "item", target, link, checks: [] }
    shown = value
    value.checks.push(scope.observe(target.element, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label", "title", "add-to-queue", "added-to-queue", "data-tooltip-target-id"] }, () => render(value)))
    for (const ms of recheckAfterMs) value.checks.push(scope.timeout(() => render(value), ms))
    render(value)
  }
  // The player replaces its end-screen cards as the grid pages, so a changed href or a removed card hides the button.
  function showCard(card: EndCard) {
    conceal()
    const value: Shown = { kind: "end-card", card, checks: [] }
    shown = value
    value.checks.push(scope.observe(card.link, { attributes: true, attributeFilter: ["href"] }, () => render(value)))
    for (const ms of recheckAfterMs) value.checks.push(scope.timeout(() => render(value), ms))
    render(value)
  }
  function refresh(event?: Event) {
    if (scope.disposed) return
    // The overlay sits beside an end card, not inside it, so moving onto the button leaves the card.
    if (shown?.kind === "end-card" && event?.composedPath().includes(lease.slot)) return
    const card = endCardAt(event?.target ?? null, document)
    const target = card ? null : supported(items.readPointed())
    if (!card && !target) { conceal(); return }
    context.health?.recheck()
    if (target) context.health?.anchorPresent("www-cards")
    const allowed = authority(view.read())
    if (!allowed) { conceal(); return }
    if (!allowed.working) {
      conceal()
      if (!noticed) { noticed = true; notices.wouldAct("queue-button") }
      return
    }
    if (card) {
      if (shown?.kind === "end-card" && shown.card.link === card.link && shown.card.videoId === card.videoId && current()) render(shown)
      else showCard(card)
      return
    }
    if (!target) return
    if (shown?.kind === "item" && sameItem(shown.target, target) && current()) { render(shown); return }
    show(target)
  }
  function announce(outcome: QueueOutcome, title: string | undefined, video: WwwItemTarget["identity"]["videoId"], revision: number, feedback: boolean) {
    const kind = toastOf(outcome, feedback)
    if (!kind) return
    const session = context.feedback.use(scope)
    if (!session) return
    let handle: ToastHandle | null = null
    const entry = outcome.kind === "confirmed" ? outcome.entry : null
    const action = kind === "added" && entry ? session.action("undo", () => undo(session, entry, video, revision, () => handle)) : null
    const content: ToastContent = { text: text.toast(kind, title), tone: tones[kind], auto: false, action }
    handle = session.toaster.show(content)
  }
  async function undo(session: Feedback, entry: QueueEntry, video: WwwItemTarget["identity"]["videoId"], revision: number, handle: () => ToastHandle | null): Promise<ToastContent | null> {
    const answer = await page.run<JobOf<"queueUndo">>({ job: { kind: "queueUndo", listId: entry.listId, setVideoId: entry.setVideoId } })
    if (scope.disposed) return null
    if (!answer.ok) {
      const plan = toastPlan({ kind: "undo-failed" }, true)
      if (!plan) throw new Error("Canonical Undo failure plan unavailable")
      return session.format(plan, {}, null)
    }
    handle()?.release()
    const state = outcomes.read(video)
    if (outcomes.revision === revision && state.kind === "added" && state.entry === entry) { outcomes.write(video, idle); render() }
    return null
  }
  function selection(value: Shown): Selection {
    const revision = outcomes.revision
    function valid() {
      if (scope.disposed || revision !== outcomes.revision || !authority(view.read())?.working) return false
      if (value.kind === "end-card") return value.card.link.isConnected && endCardAt(value.card.link, document)?.videoId === value.card.videoId
      const fresh = value.target.element.isConnected ? supported(items.recognise(value.target.element)) : null
      return !!fresh && sameItem(fresh, value.target) && thumbnailOf(fresh) === value.link
    }
    return { video: videoOf(value), anchor: value.kind === "item" ? value.link : value.card.link, valid,
      local() { if (valid()) void local(value) } }
  }
  function invoke() {
    const value = current()
    if (!value) return
    if (value.kind === "item") {
      const target = supported(items.readPointed())
      if (!target || !sameItem(target, value.target)) { refresh(); return }
    }
    if (outcomes.read(videoOf(value)).kind === "busy") return
    if (playing) playing.start(selection(value))
    else void local(value)
  }
  async function local(value: Shown) {
    const allowed = authority(view.read())
    if (!allowed?.working) return
    const video = videoOf(value)
    if (!visuals[outcomes.read(video).kind].sends) return
    const revision = outcomes.revision
    const title = value.kind === "item" ? titleOf(value.target) : value.card.title
    outcomes.write(video, busy)
    render()
    // An end card has no card data, so the gateway adds the named video to the queue's list instead.
    const answer = await page.run<JobOf<"queueAdd">>({ job: { kind: "queueAdd", videoId: video } }, value.kind === "item" ? { target: value.target.element } : undefined)
    if (scope.disposed) return
    const after = authority(view.read())
    if (!after) return
    const outcome = outcomeOf(answer)
    if (outcomes.revision === revision) {
      const next = playing ? idle : settled(outcome)
      outcomes.write(video, next)
      if (next.kind === "failed") scope.timeout(() => {
        if (outcomes.revision === revision && outcomes.read(video) === next) { outcomes.write(video, idle); render() }
      }, failedForMs)
      render()
    }
    announce(outcome, title, video, revision, after.feedback)
  }

  let playingNext = false
  /** A click on an end card while the queue plays puts that video next and plays it. YouTube would put it behind the next entry. */
  async function playNext(card: EndCard) {
    playingNext = true
    const answer = await page.run<JobOf<"queuePlayNext">>({ job: { kind: "queuePlayNext", videoId: card.videoId } }).finally(() => { playingNext = false })
    if (scope.disposed || answer.ok) return
    // Unavailable means nothing was sent, so YouTube's own click still plays the video. A synthetic click passes our listener.
    if (answer.reason === "unavailable") {
      if (card.link.isConnected) card.link.click()
      return
    }
    const kind = answer.reason === "unconfirmed" ? "unconfirmed" : "failed"
    context.feedback.use(scope)?.toaster.show({ text: text.toast(kind, card.title), tone: tones[kind], auto: false, action: null })
  }

  const address = () => document.location.pathname + document.location.search
  let shownAt = address()
  let stopNav: Dispose = nothing
  scope.add(page.onState(state => {
    if (scope.disposed) return
    if (state.kind !== "ready") {
      stopNav(); stopNav = nothing
      outcomes.reset(); conceal()
      return
    }
    if (stopNav === nothing) stopNav = scope.add(page.watch("nav", () => {
      // The nav stream also reports the player's video changing, as when the miniplayer starts after a first add. Only a new address is a new page.
      const now = address()
      if (now !== shownAt) { shownAt = now; outcomes.reset() }
      render()
    }))
  }))
  scope.add(() => { stopNav(); conceal() })
  view.subscribe(() => { if (!shown) refresh(); else render() })
  lease.tooltip(button, () => {
    const value = shown
    return label(value && playing?.busy(videoOf(value)) ? "busy" : value ? outcomes.read(videoOf(value)).kind : "idle")
  })
  scope.on(button, "click", invoke)
  if (playing && context.playing) {
    const { client } = context.playing
    scope.on(button, "contextmenu", event => {
      const value = current()
      if (!value) return
      event.preventDefault()
      event.stopImmediatePropagation()
      playing.open(selection(value))
    })
    client.watch = (video, here, anchor) => {
      const valid = () => !scope.disposed && authority(view.read())?.working === true && document.location.pathname === "/watch" &&
        new URLSearchParams(document.location.search).get("v") === video
      async function addHere() {
        if (!valid()) return
        const revision = outcomes.revision
        const answer = await page.run<JobOf<"queueAdd">>({ job: { kind: "queueAdd", videoId: video } })
        if (!scope.disposed) announce(outcomeOf(answer), undefined, video, revision, authority(view.read())?.feedback === true)
      }
      if (here) void addHere()
      else playing.start({ video, anchor, valid, local: () => void addHere() })
    }
    scope.add(() => { delete client.watch })
  }
  scope.on(document, "pointerover", refresh, { capture: true, passive: true })
  scope.on(document, "focusin", refresh, true)
  scope.on(document, "pointerout", event => { if (event.relatedTarget === null) conceal() }, true)
  scope.on(document, "fullscreenchange", refresh)
  scope.on(document, "click", event => {
    const card = endCardOf(event, document)
    if (!card || !authority(view.read())?.working) return
    event.preventDefault()
    event.stopImmediatePropagation()
    // A double-click's second click would find the video already queued and fall back to YouTube, which queues it again.
    if (!playingNext) void playNext(card)
  }, true)
}

export const queueButton: FeatureDefinition<"www", QueueButtonServices> = { id: "queue-button", start }
