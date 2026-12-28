import type { VideoId } from "../model"
import { isVideoId } from "../model/validation"
import type { PageType, QueueItemId } from "./identifiers"
import { isPageType, isQueueItemId } from "./identifiers"
import type { VideoInfo, NowPlaying } from "./media"
import { isVideoInfo, isNowPlaying } from "./media"
import type { Site, Stream } from "./vocabulary"
import { isStream } from "./vocabulary"
import { objectShape } from "./object-shape"
import type { Check } from "./object-shape"

export type PlayerData =
  /** `passed` is the last content position before an ad or a seek, when no reading has carried it yet. */
  | { ad: true; at: number; player: "watch" | "shorts"; passed?: number }
  | {
      ad: false
      at: number
      player: "watch" | "shorts"
      videoId: VideoId
      pos: number
      len: number | null
      listedLength: number | null
      rate: number
      playing: boolean
      seeking: boolean
      content: "video" | "clip" | "made-for-kids"
      isPostLiveDvr: boolean
      isLive: boolean
      isUpcoming: boolean
      isLiveContent: boolean
      passed?: number
    }
export type NavData = {
  pageType: PageType
  video: VideoInfo | null
  navigation: { kind: "watch" | "shorts"; videoId: VideoId } | { kind: "other" }
}
export type QueueData = { ids: QueueItemId[] }
export type StreamDataById = { player: PlayerData; nav: NavData; nowPlaying: NowPlaying | null; queue: QueueData }
export type StreamData<S extends Stream> = StreamDataById[S]

const boolean: Check = value => typeof value === "boolean"
const nonnegative: Check = value => typeof value === "number" && Number.isFinite(value) && value >= 0
const positive: Check = value => typeof value === "number" && Number.isFinite(value) && value > 0
const duration: Check = value => value === null || positive(value)
const player: Check = value => value === "watch" || value === "shorts"
const passed = { passed: nonnegative }
function playerData(value: unknown): boolean {
  return (
    objectShape(value, { ad: v => v === true, at: nonnegative, player }, passed) ||
    objectShape(
      value,
      {
        ad: v => v === false,
        at: nonnegative,
        player,
        videoId: isVideoId,
        pos: nonnegative,
        len: duration,
        listedLength: duration,
        rate: positive,
        playing: boolean,
        seeking: boolean,
        content: v => v === "video" || v === "clip" || v === "made-for-kids",
        isPostLiveDvr: boolean,
        isLive: boolean,
        isUpcoming: boolean,
        isLiveContent: boolean
      },
      passed
    )
  )
}
function navData(value: unknown): boolean {
  return objectShape(value, {
    pageType: isPageType,
    video: v => v === null || isVideoInfo(v),
    navigation: v => objectShape(v, { kind: x => x === "other" }) || objectShape(v, { kind: x => x === "watch" || x === "shorts", videoId: isVideoId })
  })
}
function queueData(value: unknown): boolean {
  return objectShape(value, {
    ids: v => Array.isArray(v) && v.every(isQueueItemId) && new Set(v).size === v.length
  })
}
const streamGuards = {
  player: playerData,
  nav: navData,
  nowPlaying: v => v === null || isNowPlaying(v),
  queue: queueData
} satisfies Record<Stream, Check>
export function isStreamData<S extends Stream>(stream: S, value: unknown): value is StreamData<S> {
  try {
    return isStream(stream) && streamGuards[stream](value)
  } catch {
    return false
  }
}
const streamSites = {
  player: ["www"],
  nav: ["www", "music"],
  nowPlaying: ["music"],
  queue: ["music"]
} satisfies Record<Stream, readonly Site[]>
export function supportsStream(site: Site, stream: Stream): boolean {
  return streamSites[stream].some(supported => supported === site)
}
