import { playback, type Needle, type Source } from "./needles"
import { playerWall, wall, type Answer, type Check, type Site } from "./outcome"
import { initialPlayer } from "./public-reads"

/** Desktop browsers get different builds, so the static watch reads YouTube as both. */
export const agents = {
  Chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36",
  Firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0"
} as const
export type Agent = keyof typeof agents

/** A file YouTube served, or why there is none. `lost` means YouTube answered, but the watch no longer finds the file. */
export type File = { readonly kind: "read"; readonly text: string } | { readonly kind: "blocked" | "lost"; readonly why: string }
export type Files = { readonly agent: Agent; readonly site: Site; readonly files: Record<Source, File> }

export type Fetch = (url: string, init?: RequestInit) => Promise<Answer>
export function browserFetch(agent: Agent): Fetch {
  return async (url, init) => {
    try {
      const response = await fetch(url, {
        ...init,
        // SOCS=CAI is the answer "Reject all" on YouTube's cookie banner. Without it, visitors from the EU can get the banner instead of the page.
        headers: { "User-Agent": agents[agent], "Accept-Language": "en-US,en;q=0.9", Cookie: "SOCS=CAI", ...(init?.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(30_000)
      })
      const location = init?.redirect === "manual" ? response.headers.get("location") : null
      return { url: location ? new URL(location, url).href : response.url || url, status: response.status, text: await response.text() }
    } catch {
      // No connection or no answer in 30 seconds. HTTP 599 stands for it, and reads as an outage.
      return { url, status: 599, text: "" }
    }
  }
}

const pages: Record<Site, string> = { YouTube: "https://www.youtube.com/watch?v=jNQXAC9IVRw", "YouTube Music": "https://music.youtube.com/" }

function attribute(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map(match => match[1]!.replaceAll("&amp;", "&"))
}
/** Where a page loads its app code, its player code and its styles from. */
export function links(html: string, origin: string): Record<Exclude<Source, "page" | "video">, string[]> {
  const url = (path: string) => new URL(path, origin).href
  const app = attribute(html, /<script[^>]*\bid="base-js"[^>]*\bsrc="([^"]+)"/g).map(url)
  // YouTube splits its app: the page names a first file ending in /m=base, and that file loads the rest as `late,app`.
  const rest = app.filter(path => path.endsWith("/m=base") && path.includes("/d=1/")).map(path => path.replace("/d=1/", "/d=1/exm=base/ed=1/").replace(/\/m=base$/, "/m=late,app"))
  const player = attribute(html, /"jsUrl":"([^"]+\/base\.js)"/g).map(url)
  const styles = attribute(html, /<link[^>]*\bhref="([^"]+(?:\.css|\/ss\/[^"]+))"/g).map(url)
  return { app: [...new Set([...app, ...rest])], player: [...new Set(player)], styles: [...new Set(styles)] }
}

async function read(get: Fetch, urls: readonly string[]): Promise<File> {
  if (urls.length === 0) return { kind: "lost", why: "the page no longer names this file where the watch looks" }
  const texts: string[] = []
  for (const url of urls) {
    const answer = await get(url)
    const why = wall(answer)
    if (why) return { kind: "blocked", why }
    if (answer.status !== 200) return { kind: "lost", why: `YouTube answered HTTP ${answer.status} for a file the page names` }
    texts.push(answer.text)
  }
  return { kind: "read", text: texts.join("\n") }
}

/** What a watch page tells the player about its video. YouTube leaves most of it out when it refuses to play the video. */
export function videoFile(html: string): File {
  const player = initialPlayer(html)
  if (!player) return { kind: "lost", why: "the page no longer describes its video where the watch looks" }
  const why = playerWall(player)
  return why ? { kind: "blocked", why } : { kind: "read", text: JSON.stringify(player) }
}

export async function fetchFiles(agent: Agent, site: Site, get: Fetch): Promise<Files> {
  const answer = await get(pages[site])
  const why = wall(answer)
  const page: File = why
    ? { kind: "blocked", why }
    : answer.status === 200 && answer.text.includes("ytcfg.set(")
      ? { kind: "read", text: answer.text }
      : { kind: "lost", why: `the page no longer holds YouTube's settings (HTTP ${answer.status})` }
  if (page.kind !== "read") return { agent, site, files: { page, video: page, app: page, player: page, styles: page } }
  const none = { kind: "read", text: "" } as const
  const found = links(page.text, pages[site])
  const [app, player, styles] = await Promise.all([read(get, found.app), read(get, found.player), site === "YouTube" ? read(get, found.styles) : none])
  return { agent, site, files: { page, video: site === "YouTube" ? videoFile(page.text) : none, app, player, styles } }
}

const sources: Record<Source, string> = { page: "page", video: "description of the video", app: "app code", player: "player code", styles: "styles" }

/** One check for every kind of file, so losing track of a file is one miss and not one for every string in it. */
export function judgeFiles(all: readonly Files[], breaks: readonly string[]): Check[] {
  return all.flatMap(({ agent, site, files }) =>
    (Object.keys(sources) as Source[]).flatMap(source => {
      const file = files[source]
      if (file.kind === "read" && file.text === "") return []
      return {
        id: `${site === "YouTube" ? "www" : "music"}.file.${source}.${agent.toLowerCase()}`,
        site,
        what: `The watch can read the ${sources[source]} served to ${agent}`,
        breaks: file.kind === "lost" ? [] : source === "video" ? playback : breaks,
        outcome: file.kind === "read" ? "green" : file.kind === "lost" ? "red" : "inconclusive",
        detail: file.kind === "read" ? "Found" : file.why
      } satisfies Check
    })
  )
}

/** A string missing for one browser is a miss. A string in a file nobody could read is unknown. */
export function judgeNeedle(needle: Needle, all: readonly Files[]): Check {
  const files = all.filter(entry => entry.site === needle.site).map(({ agent, files }) => ({ agent, file: files[needle.source] }))
  const missing = files.filter(({ file }) => file.kind === "read" && !needle.pattern.test(file.text)).map(({ agent }) => agent)
  const unread = files.filter(({ file }) => file.kind !== "read").map(({ agent }) => agent)
  return {
    id: needle.id,
    site: needle.site,
    what: `${needle.site}'s ${sources[needle.source]} still uses \`${needle.name}\``,
    breaks: needle.breaks,
    outcome: missing.length ? "red" : unread.length || files.length === 0 ? "inconclusive" : "green",
    detail: missing.length ? `Missing for ${missing.join(" and ")}` : unread.length || files.length === 0 ? `Unread for ${unread.join(" and ") || "every browser"}` : "Found"
  }
}
