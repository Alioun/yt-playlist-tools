import type { Job } from "../shared/contracts"
import type { MusicPagePort } from "../page/gateway/music-queue"
import type { AttemptContext, Dispatch, GatewayRequestPort, RequestPath, RequestSpec, Route, RouteTable } from "../page/gateway/port"
import type { WwwQueuePort } from "../page/gateway/www-queue"
import { field, queueRenderer } from "../page/read-parsers"
import type { Grant } from "./command"

/** The request the agent is serving. Asks run one at a time, so one value describes the whole page. */
export type Turn = {
  job: Job | null
  route: string | null
  grant: Grant
  /** Set when a write may have left for YouTube. */
  sent: boolean
}

const reads: readonly RequestPath[] = ["account/account_menu", "playlist/get_add_to_playlist", "browse", "next", "reel/reel_item_watch", "navigation/resolve_url"]
const editEndpoints: Partial<Record<RequestPath, string>> = {
  "browse/edit_playlist": "playlistEditEndpoint",
  "playlist/create": "createPlaylistServiceEndpoint",
  "playlist/delete": "deletePlaylistEndpoint"
}
const temporaryList = (id: unknown) => typeof id === "string" && id.startsWith("TL")

/** Edits and deletes only for this run's playlists, and creates only its next private one. Transports send the body or the endpoint, so both must agree. */
export function mayRequest(spec: RequestSpec, grant: Grant): boolean {
  if (reads.includes(spec.path)) return true
  const endpoint = editEndpoints[spec.path]
  if (!endpoint || field(spec.endpoint, endpoint) !== spec.body) return false
  const { playlistId, title, privacyStatus } = spec.body
  if (spec.path === "playlist/create") return grant.title !== null && title === grant.title && privacyStatus === "PRIVATE"
  return typeof playlistId === "string" && grant.playlists.includes(playlistId)
}

/** YouTube's play queue is a temporary playlist whose ID starts with TL. Commands for any other playlist are refused. */
export function mayQueue(endpoint: Record<string, unknown>): boolean {
  const commands = Object.keys(endpoint).filter(key => /(?:Endpoint|Command)$/.test(key))
  const [name] = commands
  if (!name || commands.length !== 1) return false
  const body = endpoint[name]
  if (name === "playlistEditEndpoint" || name === "watchEndpoint") return temporaryList(field(body, "playlistId"))
  if (name === "refreshPlaylistCommand") return temporaryList(field(body, "listId"))
  const actions = field(body, "actions")
  return (
    name === "signalServiceEndpoint" &&
    Array.isArray(actions) &&
    actions.length > 0 &&
    actions.every(action => {
      const list = field(action, "addToPlaylistCommand")
      return Object.keys(action ?? {}).length === 1 && field(list, "listType") === "PLAYLIST_EDIT_LIST_TYPE_QUEUE"
    })
  )
}

/** With a forced route, every other route of the same job looks missing to the gateway. Routes a job borrows from another stay. */
function hidden(table: RouteTable, turn: Turn, is: (route: Route) => boolean): boolean {
  return turn.route !== null && turn.job !== null && table[turn.job.kind].some(route => route.id !== turn.route && is(route))
}

const refused: Dispatch = { kind: "blocked", failure: { ok: false, reason: "failed" } }

export function gateRequests(port: GatewayRequestPort, table: RouteTable, turn: () => Turn): GatewayRequestPort {
  return {
    has: via => !hidden(table, turn(), route => route.kind === "request" && route.via === via) && port.has(via),
    async send(via, spec, context) {
      const now = turn()
      if (!mayRequest(spec, now.grant)) return refused
      if (reads.includes(spec.path)) return port.send(via, spec, context)
      const before = now.sent
      now.sent = true
      const dispatched = await port.send(via, spec, context)
      if (dispatched.kind !== "pending") now.sent = before
      return dispatched
    }
  }
}

export function gateWwwQueue(port: WwwQueuePort): WwwQueuePort {
  return { ...port, resolve: (endpoint: Record<string, unknown>, context: AttemptContext) => (mayQueue(endpoint) ? port.resolve(endpoint, context) : refused) }
}

/** `original` holds the queue entries the page had before this run, which the run may never remove or move. */
export function gateMusicPage(port: MusicPagePort, table: RouteTable, turn: () => Turn, original: ReadonlySet<string>): MusicPagePort {
  const added = (id: unknown) => {
    if ((typeof id !== "string" && typeof id !== "number") || original.has(String(id))) throw new Error("Not this run's queue entry")
  }
  return {
    ...port,
    has: handler => !hidden(table, turn(), route => route.kind === "handler" && route.handler === handler) && port.has(handler),
    remove(id) {
      added(id)
      port.remove(id)
    },
    drop(entry, to) {
      added(field(queueRenderer(entry), "navigationEndpoint", "watchEndpoint", "index"))
      port.drop(entry, to)
    },
    service(endpoint) {
      const { job, grant } = turn()
      const liked = field(endpoint, "likeEndpoint", "target", "videoId")
      const wanted = job?.kind === "like" ? grant.song !== null && liked === grant.song : job?.kind === "library" && grant.song !== null && field(endpoint, "feedbackEndpoint") !== undefined
      if (!wanted) throw new Error("Not this run's song")
      turn().sent = true
      port.service(endpoint)
    }
  }
}
