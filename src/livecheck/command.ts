import type { Job, RouteId } from "../shared/contracts"
import type { VideoId } from "../shared/model/validation"

export const askEvent = "pp-livecheck-ask"
/** The registered agent, `src/entrypoints/livecheck-agent`. */
export const agentFile = "livecheck-agent.js"

export type LikeStatus = "LIKE" | "DISLIKE" | "INDIFFERENT"
export type Song = { like: LikeStatus; inLibrary: boolean }

/** What this run may write. The agent refuses every other write before it reaches YouTube. */
export type Grant = {
  /** Playlists this run created. */
  playlists: readonly string[]
  /** The title of the one playlist this request may create. */
  title: string | null
  /** The song whose like and library state this run changes and restores. */
  song: string | null
}
export type Ask =
  | { do: "status" }
  /** Runs a product job. With a route, the job's other routes are hidden from the gateway. `chosen` uses the element the last `choose` found. */
  | { do: "job"; job: Job; route?: RouteId; chosen?: boolean }
  /** Finds a card or queue row, for the jobs that act on one. */
  | { do: "choose"; videoId?: string }
  | { do: "deletePlaylist"; playlistId: string }
  | { do: "press"; what: "account" | "close" | "miniplayer" }
  | { do: "play" }
  | { do: "player" }
  | { do: "queue" }
  /** Starts YouTube's play queue on the watch page. Perchling does that signed out alone, so no signed-in job can. */
  | { do: "startQueue"; videoId: VideoId }
  | { do: "song"; videoId: string }
  | { do: "restoreLibrary"; videoId: string; inLibrary: boolean }
  /** Whether one of YouTube's toasts shows. */
  | { do: "toast" }
export type Envelope = { ask: Ask; acct: string | null; grant: Grant }

export type PageStatus = { page: string; path: string; ready: boolean; signedIn: boolean; acct: string | null }
/** `sent` says whether a write left for YouTube, and `noise` whether a YouTube popup or toast appeared. */
export type JobReply = { result: unknown; sent: boolean; noise: boolean }
export type Answers = {
  status: PageStatus
  job: JobReply
  choose: { data: unknown; at: { x: number; y: number } } | null
  deletePlaylist: { sent: boolean; deleted: boolean }
  press: boolean
  play: boolean
  player: { data: unknown; methods: boolean }
  queue: { ids: (string | number)[]; current: number } | null
  startQueue: boolean
  song: Song | null
  restoreLibrary: boolean
  toast: boolean
}
export type Reply<K extends Ask["do"] = Ask["do"]> = { ok: true; value: Answers[K] } | { ok: false; why: "account" | "error" }
