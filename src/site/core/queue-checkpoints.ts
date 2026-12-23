import type { QueueActivity, QueueProbe } from "../../shared/contracts/queue-routing"
import type { TabView } from "../../shared/contracts/tab-view"
import type { VideoId } from "../../shared/model"
import type { ExtLink } from "./extlink"
import type { WwwItems } from "./items-www"

export type EditCheck = (probe: QueueProbe) => boolean
type NativeQueue = { items: Pick<WwwItems, "recognise">; inspect(): Promise<QueueProbe | null> }
type NativeEdit = { kind: "append" | "remove"; video: VideoId }
const panel = "ytd-playlist-panel-renderer[playlist-type='TLPQ']:not([hidden])"
const add = "[aria-label='Add to queue' i], [title='Add to queue' i], [data-tooltip-target-id='add-to-queue']"
const remove = "[aria-label='Remove from queue' i], [title='Remove from queue' i]"
const thumbnail = "ytd-thumbnail-overlay-toggle-button-renderer, yt-thumbnail-hover-overlay-toggle-actions-view-model, a#thumbnail, a.ytLockupViewModelContentImage, a.yt-lockup-view-model__content-image"

function nativeEdit(event: MouseEvent, items: NativeQueue["items"]): NativeEdit | undefined {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
  const control = event.target.closest(`${add}, ${remove}`)
  if (!control?.closest("button, [role=button], yt-icon-button, ytd-thumbnail-overlay-toggle-button-renderer") || control.closest("[disabled], [aria-disabled=true], [hidden]")) return
  const item = items.recognise(control)
  if (item.kind !== "pointed-item") return
  const { family, identity } = item.target
  if (control.matches(remove)) {
    if (family === "playlist-panel" && control.closest(panel)) return { kind: "remove", video: identity.videoId }
  } else if (family !== "playlist-panel" && control.closest(thumbnail)) return { kind: "append", video: identity.videoId }
}

function matchesEdit(before: QueueProbe, after: QueueProbe, edit: NativeEdit) {
  const a = before.view.queue, b = after.view.queue
  if (before.acct !== after.acct || before.view.session !== after.view.session || before.grant !== after.grant) return false
  if (!a?.checkpoint || !b?.checkpoint || a.playing || b.playing || a.listId !== b.listId || a.current !== b.current || a.videoId !== b.videoId) return false
  const [shorter, longer] = edit.kind === "remove" ? [b.entries, a.entries] : [a.entries, b.entries]
  if (longer.length !== shorter.length + 1) return false
  let index = shorter.length
  if (edit.kind === "remove") {
    // The row link identifies the video, not which copy of a repeated video was removed.
    index = longer.findIndex(entry => entry.videoId === edit.video)
    if (shorter.some(entry => entry.videoId === edit.video)) return false
  }
  if (longer[index]?.videoId !== edit.video) return false
  return shorter.every((entry, i) => {
    const other = longer[i < index ? i : i + 1]
    return entry.videoId === other?.videoId && entry.setVideoId === other.setVideoId
  })
}

export function queueCheckpoints(doc: Document, link: Pick<ExtLink<TabView>, "onView">, send: (kind: QueueActivity["kind"], check?: EditCheck) => void, native?: NativeQueue) {
  let stop = () => {}
  let grant: string | undefined
  let account: TabView["acct"] | undefined
  const unsubscribe = link.onView(view => {
    const next = view && !view.private && !view.paused && view.site === "www" ? view.queueGrant : undefined
    if (next === grant && view?.acct === account) return
    stop()
    grant = next
    account = view?.acct
    if (!grant) return
    let last: number | undefined,
      seen = false
    function hasQueue() {
      return new URLSearchParams(doc.location.search).get("list")?.startsWith("TLPQ") || !!doc.querySelector(panel)
    }
    let pending: { before: Promise<QueueProbe | null>; edit: NativeEdit; href: string; timer: ReturnType<typeof setTimeout> } | undefined
    let revision = 0
    function cancel() {
      revision++
      if (pending) clearTimeout(pending.timer)
      pending = undefined
    }
    function click(event: MouseEvent) {
      if (!event.isTrusted) return
      cancel()
      if (!native) return
      const edit = nativeEdit(event, native.items)
      if (!edit || !hasQueue()) return
      // Only the first update within one queue probe deadline can confirm the click.
      pending = { before: native.inspect(), edit, href: doc.location.href, timer: setTimeout(cancel, 3000) }
    }
    async function updated() {
      const intent = pending
      if (native && intent) {
        clearTimeout(intent.timer)
        pending = undefined
        const start = revision
        const [before, after] = await Promise.all([intent.before, native.inspect()])
        if (start !== revision) return
        const check: EditCheck = result => start === revision && doc.location.href === intent.href && !!before && matchesEdit(before, result, intent.edit)
        if (after && check(after)) {
          seen = true
          send("edit", check)
          return
        }
      }
      position()
    }
    function media(event: Event) {
      const video = event.target
      if (!(video instanceof HTMLVideoElement) || video.seeking || !video.matches("#movie_player video.html5-main-video")) return
      if (event.type === "timeupdate") {
        if (video.paused || video.ended || (last !== undefined && video.currentTime >= last && video.currentTime - last < 10)) return
        if (!hasQueue()) return
        seen = true
        last = video.currentTime
        send("view")
      } else {
        last = undefined
        position()
      }
    }
    function position() {
      const present = hasQueue()
      if (present || seen) send("position")
      seen = present
    }
    const exit = (event: PageTransitionEvent) => {
      cancel()
      if (seen || hasQueue()) send(event.persisted ? "position" : "exit")
    }
    const events = ["timeupdate", "seeked", "pause", "ended"]
    for (const name of events) doc.addEventListener(name, media, true)
    doc.addEventListener("click", click, true)
    doc.addEventListener("yt-navigate-start", cancel, true)
    doc.addEventListener("yt-playlist-data-updated", updated, true)
    doc.defaultView?.addEventListener("pagehide", exit)
    // The browser can restore a paused tab before this document receives its first grant.
    position()
    stop = () => {
      for (const name of events) doc.removeEventListener(name, media, true)
      cancel()
      doc.removeEventListener("click", click, true)
      doc.removeEventListener("yt-navigate-start", cancel, true)
      doc.removeEventListener("yt-playlist-data-updated", updated, true)
      doc.defaultView?.removeEventListener("pagehide", exit)
    }
  })
  return () => {
    unsubscribe()
    stop()
  }
}
