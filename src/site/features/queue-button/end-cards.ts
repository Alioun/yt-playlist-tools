import { isVideoId, type VideoId } from "../../../shared/model/validation"

/** The suggestion grid at a video's end, its older wall, and the creator's own end-screen videos. */
export const endCards = "a.ytp-modern-videowall-still, a.ytp-videowall-still, .ytp-ce-video a.ytp-ce-covering-overlay"
const titles = ".ytp-modern-videowall-still-info-title, .ytp-videowall-still-info-title, .ytp-ce-video-title"
/** YouTube marks its queue panel with the queue's list prefix. A playlist's panel carries that playlist's own. */
export const queuePanel = "ytd-playlist-panel-renderer[playlist-type='TLPQ']:not([hidden])"

export type EndCard = { readonly link: HTMLAnchorElement; readonly videoId: VideoId; readonly title: string | undefined }

/** The end-screen video under this element while YouTube's queue plays. Lists, mixes and other links give null. */
export function endCardAt(target: EventTarget | null, document: Document): EndCard | null {
  const realm = document.defaultView
  if (!realm || !(target instanceof realm.Element)) return null
  const link = target.closest(endCards)
  if (!(link instanceof realm.HTMLAnchorElement) || link.dataset.isList === "true" || link.dataset.isMix === "true") return null
  if (!document.querySelector(queuePanel)) return null
  let url: URL
  try { url = new URL(link.href) } catch { return null }
  const videoId = url.searchParams.get("v")
  if (url.hostname !== "www.youtube.com" || url.pathname !== "/watch" || url.searchParams.has("list") || !isVideoId(videoId)) return null
  return { link, videoId, title: link.querySelector(titles)?.textContent?.trim() || undefined }
}

/** The end-screen video a plain click opens while YouTube's queue plays, or null when YouTube should handle the click. */
export function endCardOf(event: MouseEvent, document: Document): EndCard | null {
  if (!event.isTrusted || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return null
  return endCardAt(event.target, document)
}
