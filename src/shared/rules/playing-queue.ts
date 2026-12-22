import { isVideoId, type VideoId } from "../model/validation"

/** Only the clicked address is available to the link menu. */
export function queueLink(href: string): VideoId | null {
  if (!/^https:\/\/(?:youtu\.be|(?:(?:www|m)\.)?youtube\.com)\//i.test(href) || /[\s\\]/.test(href)) return null
  const path = href.split(/[?#]/, 1)[0]?.replace(/^https:\/\/[^/]+/i, "")
  if (!path) return null
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.pathname !== path) return null
  const query = url.searchParams.getAll("v")
  const id = url.hostname === "youtu.be" ? /^\/([^/]+)\/?$/.exec(path)?.[1] : path === "/watch" ? query[0] : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(path)?.[1]
  return isVideoId(id) && query.every(value => value === id) ? id : null
}
