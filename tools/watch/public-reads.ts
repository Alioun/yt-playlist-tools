import type { Job } from "../../src/shared/contracts"
import { isVideoId } from "../../src/shared/model/validation"
import type { GatewayRequestPort, HttpAnswer } from "../../src/page/gateway/port"
import { requestFor } from "../../src/page/gateway/requests"
import { dispatchWwwRequest } from "../../src/page/gateway/www-request"
import { wwwGateway } from "../../src/page/gateway/www"
import { createJobsGateway } from "../../src/page/jobs-gateway"
import { answerFailure } from "../../src/page/parsers/playlists"
import { parseQueueReplay } from "../../src/page/parsers/music-queue"
import { createReadGateway } from "../../src/page/read-gateway"
import { field } from "../../src/page/read-parsers"
import type { PageReadPort } from "../../src/page/read-port"
import type { Fetch } from "./files"
import { feature } from "./needles"
import { playerWall, videoWall, wall, type Answer, type Check } from "./outcome"

const origin = "https://www.youtube.com"
const video = "jNQXAC9IVRw"
const videoChannel = "UC4QobU6STFB0P71PMvOGN5A"
const youtubeChannel = "UCBR8-60-B28hp2BmDPdntcQ"
const song = "lYBUbBu4W08"
const gathered = [video, "aqz-KE-bpKQ", "dQw4w9WgXcQ"]

/** The object literal that starts at `start`, by counting braces outside strings. */
function objectAt(text: string, start: number): unknown {
  let depth = 0
  let quoted = false
  for (let index = start; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === "\\") index++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === "{") depth++
    else if (char === "}" && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, index + 1))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}
/** The settings a page gives YouTube's code, from every `ytcfg.set({…})` in it. */
export function pageConfig(html: string): Record<string, unknown> {
  return Object.assign({}, ...[...html.matchAll(/ytcfg\.set\((?=\{)/g)].map(match => objectAt(html, match.index + match[0].length) ?? {})) as Record<string, unknown>
}
export function initialPlayer(html: string): unknown {
  const start = /ytInitialPlayerResponse\s*=\s*(?=\{)/.exec(html)
  return start ? objectAt(html, start.index + start[0].length) : undefined
}

/** The product's own gateway over plain requests: no page, no account, and nothing it could write to. */
function gateway(config: Record<string, unknown>, pathname: string, get: Fetch) {
  const answers: Answer[] = []
  const page: PageReadPort = {
    config: key => config[key],
    read: what => (what === "location" ? { origin, pathname, search: "", href: origin + pathname } : undefined),
    on: () => () => {},
    settle: () => {},
    has: () => false
  }
  const send = async (url: string, init: RequestInit): Promise<HttpAnswer> => {
    const answer = await get(url, { method: "POST", body: init.body, headers: { ...(init.headers as Record<string, string>), Origin: origin }, signal: init.signal })
    answers.push(answer)
    let body: unknown = null
    try {
      body = JSON.parse(answer.text)
    } catch {}
    return { http: answer.status, body }
  }
  const requests: GatewayRequestPort = {
    has: via => via === "plain",
    send: (via, spec, context) =>
      via === "plain"
        ? dispatchWwwRequest({
            signed: false,
            spec,
            context,
            port: {
              site: "www",
              origin: () => origin,
              config: page.config,
              cookie: () => null,
              now: () => Date.now(),
              sha1: async () => new ArrayBuffer(20),
              fetch: (url, init) => send(url, init)
            }
          })
        : { kind: "not-sent", cause: "missing" }
  }
  const reads = createReadGateway({ site: "www", page })
  return { jobs: createJobsGateway({ site: wwwGateway(), reads, requests }), requests, answers }
}

type Verdict = { readonly blocked?: string | undefined; readonly miss?: string | undefined }
function check(id: string, what: string, breaks: readonly string[], { blocked, miss }: Verdict, site: Check["site"] = "YouTube"): Check {
  return { id, site, what, breaks, outcome: blocked ? "inconclusive" : miss ? "red" : "green", detail: blocked ?? miss ?? "Read correctly" }
}
const firstWall = (answers: readonly Answer[]) => answers.map(answer => wall(answer) ?? videoWall(answer)).find(why => why !== undefined)

export async function publicReads(html: string, get: Fetch): Promise<Check[]> {
  const config = pageConfig(html)
  async function job(id: string, what: string, wanted: Job, pathname: string, expected: string): Promise<Check> {
    const { jobs, answers } = gateway(config, pathname, get)
    const result = await jobs.run(wanted)
    const channel = result.ok ? field(result.data, "channelId") : undefined
    return check(id, what, [feature.autoAdd], {
      blocked: channel === expected ? undefined : firstWall(answers),
      miss: channel === expected ? undefined : `Expected ${expected}, read ${result.ok ? String(channel) : `a failure: ${result.reason}`}`
    })
  }
  async function refused(id: string, what: string, wanted: Job): Promise<Check> {
    const { requests, answers } = gateway(config, "/watch", get)
    const spec = requestFor(wanted, false)
    const sent = spec && (await requests.send("plain", spec, { check: () => null, notice() {}, observe() {} }))
    const answer = sent?.kind === "pending" ? await sent.answer : undefined
    const failure = answer && answerFailure(answer.http, answer.body)
    return check(id, what, [feature.autoAdd, feature.keys, feature.quickSave, feature.save], {
      blocked: firstWall(answers),
      miss: answer?.http === 401 && failure ? undefined : `Expected a refusal with HTTP 401, got ${answer ? `HTTP ${answer.http}` : "no answer"}`
    })
  }
  const player = initialPlayer(html)
  const details = field(player, "videoDetails")
  const videoId = field(details, "videoId")
  const page = check("www.read.player", "The watch page describes the video it plays", [feature.autoAdd, feature.save, feature.keys], {
    blocked: playerWall(player),
    miss: isVideoId(videoId) && videoId === video && field(details, "channelId") === videoChannel ? undefined : "The video's ID or channel is missing"
  })
  if (!isVideoId(video)) throw Error("The watch's own video ID is malformed")
  return [
    page,
    ...(await Promise.all([
      job("www.read.channel-link", "A channel's handle leads to the channel", { kind: "resolveChannel", input: "@YouTube" }, "/watch", youtubeChannel),
      job("www.read.channel-of-video", "A video leads to its channel", { kind: "channelOf", videoId: video }, "/watch", videoChannel),
      job("www.read.channel-of-short", "A Short leads to its channel", { kind: "channelOf", videoId: video }, `/shorts/${video}`, videoChannel),
      refused("www.read.membership-signed-out", "Without an account, YouTube refuses to list the playlists that hold a video", { kind: "membership", videoId: video }),
      refused("www.read.playlists-signed-out", "Without an account, YouTube refuses to list playlists", { kind: "playlists" }),
      gatherLink(get)
    ]))
  ]
}

/** Gather tabs opens `watch_videos`, and YouTube turns the videos into a temporary list. */
async function gatherLink(get: Fetch): Promise<Check> {
  const id = "www.read.gather-link"
  const what = "A link with several videos opens them as one list, in order"
  const redirect = await get(`${origin}/watch_videos?video_ids=${gathered.join(",")}`, { redirect: "manual" })
  const target = new URL(redirect.url)
  const blocked = wall(redirect)
  if (blocked || redirect.status !== 303 || !target.searchParams.get("list")?.startsWith("TLGG"))
    return check(id, what, [feature.gather], { blocked, miss: `Expected a redirect to a temporary list, got HTTP ${redirect.status}` })
  const page = await get(target.href)
  const listed = [...page.text.matchAll(/"playlistPanelVideoRenderer":\{.*?"videoId":"([\w-]{11})"/g)].map(match => match[1])
  return check(id, what, [feature.gather], {
    blocked: wall(page),
    miss: listed.join() === gathered.join() ? undefined : `Expected ${gathered.join(", ")}, the list holds ${listed.join(", ") || "nothing"}`
  })
}

export async function musicReads(html: string, get: Fetch): Promise<Check[]> {
  const music = "https://music.youtube.com"
  const answer = await get(`${music}/youtubei/v1/music/get_queue?prettyPrint=false`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: music },
    body: JSON.stringify({ context: pageConfig(html).INNERTUBE_CONTEXT, videoIds: [song] })
  })
  let body: unknown = null
  try {
    body = JSON.parse(answer.text)
  } catch {}
  return [
    check(
      "music.read.queue-item",
      "YouTube Music describes a song for the queue",
      [feature.music, feature.musicKeys],
      { blocked: wall(answer), miss: parseQueueReplay(body)?.items.length === 1 ? undefined : `The answer holds no song the product can read (HTTP ${answer.status})` },
      "YouTube Music"
    )
  ]
}
