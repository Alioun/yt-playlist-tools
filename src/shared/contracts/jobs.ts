import { isQueueOperation, isQueueReceipt, type QueueOperation, type QueueReceipt } from "./playing-queue"
import type { AccountKey, AccountLabel, ChannelId, PlaylistId, VideoId } from "../model"
import { isAccountKey, isChannelId, isPlaylistId, isVideoId } from "../model/validation"
import type { JobId, Privacy, Site } from "./vocabulary"
import { isJobId, isPrivacy } from "./vocabulary"
import type { RouteId, SetVideoId, QueueListId, QueueItemId } from "./identifiers"
import { isRouteId, isSetVideoId, isQueueListId, isQueueItemId } from "./identifiers"
import type { QueueInsertEndpoint, LikeEndpoint, LibraryEndpoint, NavigationEndpoint } from "./endpoints"
import { isQueueInsertEndpoint, isLikeEndpoint, isLibraryEndpoint, isNavigationEndpoint } from "./endpoints"
import type { VideoInfo, NowPlaying, ItemInfo } from "./media"
import { isVideoInfo, isNowPlaying, isItemInfo } from "./media"
import { isJsonValue } from "./json"
import { bool as boolean, natural as integer, objectShape } from "./object-shape"
import type { Check } from "./object-shape"
import type { JobFailure } from "./results"
import { isJobFailure } from "./results"
import type { MusicAdFailure } from "./music-playback"
import { isMusicAdFailure } from "./music-playback"

type EmptyInput = Record<never, never>
export type RemovalIdentity = { setVideoId: SetVideoId; videoId?: never } | { videoId: VideoId; setVideoId?: never }
export type JobInputById = {
  account: EmptyInput
  accountLabel: EmptyInput
  membership: { videoId: VideoId }
  playlists: EmptyInput
  ownedPlaylists: EmptyInput
  add: { playlistId: PlaylistId; videoId: VideoId }
  remove: { playlistId: PlaylistId } & RemovalIdentity
  addBatch: { playlistId: PlaylistId; videoIds: VideoId[] }
  removeBatch: { playlistId: PlaylistId; setVideoIds: SetVideoId[] }
  save: { playlistId: PlaylistId; videoId: VideoId }
  unsave: { playlistId: PlaylistId } & RemovalIdentity
  create: { title: string; privacy: Privacy; videoId?: VideoId }
  channelOf: { videoId: VideoId }
  resolveChannel: { input: string }
  videoInfo: EmptyInput
  /** The video that was clicked. The page adds no other, whatever the card holds by then. */
  queueAdd: { videoId: VideoId }
  playingQueue: { operation: QueueOperation }
  queueUndo: { listId: QueueListId; setVideoId: SetVideoId }
  /** The end-screen video to play now, ahead of the rest of the queue. */
  queuePlayNext: { videoId: VideoId }
  queueAddList: { videoIds: VideoId[] }
  /** `at` is the right-click's viewport point, where the menu opens. */
  openCardMenu: { videoId: VideoId; at: { x: number; y: number } }
  itemInfo: EmptyInput
  queueInsert: { endpoint: QueueInsertEndpoint; position: "next" | "end" }
  queueRemove: { id: QueueItemId }
  queueRemoveIds: { ids: QueueItemId[] }
  queueMove: { id: QueueItemId; to: "next" | "end" | number }
  queueReinsert: { videoId: VideoId; index: number }
  like: { endpoint: LikeEndpoint }
  library: { endpoint: LibraryEndpoint }
  navigate: { endpoint: NavigationEndpoint }
  nowPlaying: EmptyInput
  castState: EmptyInput
}
export type JobById = { [K in JobId]: { kind: K } & JobInputById[K] }
export type Job = JobById[JobId]
export type JobOf<K extends JobId> = JobById[K]
export type MembershipRow = { id: PlaylistId; title: string; privacy?: Privacy; count?: number; contains: boolean | null }
export type PlaylistRow = { id: PlaylistId; title: string; privacy?: Privacy; count?: number; thumb?: string }
export type BatchAddResult = { videoId: VideoId; setVideoId: SetVideoId | null; failure?: never } | { videoId: VideoId; failure: JobFailure; setVideoId?: never }
export type AccountData = { signedIn: true; acct: AccountKey } | { signedIn: false; acct: null }
export type QueueAddData = { confirmed: false; quiet: boolean } | { confirmed: true; quiet: boolean; undo?: { listId: QueueListId; setVideoId: SetVideoId } }
export type JobDataById = {
  account: AccountData
  accountLabel: AccountLabel
  membership: MembershipRow[]
  playlists: PlaylistRow[]
  /** The playlists the tab's account owns, when YouTube's add-to list and Playlists page agree. Always holds Watch later (ACC-35). */
  ownedPlaylists: PlaylistId[]
  // Success confirms a new entry. Null normalizes only its missing returned ID, never an uncertain write.
  add: { setVideoId: SetVideoId | null }
  remove: null
  addBatch: { results: BatchAddResult[] }
  removeBatch: { removed: number }
  save: { setVideoId: SetVideoId | null }
  unsave: null
  create: { playlistId: PlaylistId }
  channelOf: { channelId: null } | { channelId: ChannelId; title?: string; handle?: string }
  resolveChannel: { channelId: ChannelId; title: string; handle?: string }
  videoInfo: VideoInfo
  queueAdd: QueueAddData
  playingQueue: QueueReceipt
  queueUndo: null
  queuePlayNext: { played: true }
  queueAddList: { confirmed: boolean; count: number }
  openCardMenu: null
  itemInfo: ItemInfo
  queueInsert: { ids: QueueItemId[] }
  queueRemove: { index: number }
  queueRemoveIds: { removed: number }
  /** `moved` is false when the entry already sat where it was sent, so nothing fired (YM-MOVE-5). */
  queueMove: { from: number; moved: boolean }
  queueReinsert: { id: QueueItemId }
  like: null
  library: { inLibrary: boolean }
  navigate: { navigated: true }
  nowPlaying: NowPlaying | null
  castState: { casting: boolean }
}
export type JobData<J extends Job> = JobDataById[J["kind"]]
type JobFailureDetailById = { [K in JobId]: K extends "nowPlaying" ? MusicAdFailure : never }
export type JobFailureFor<J extends Job = Job> = JobFailure | JobFailureDetailById[J["kind"]]
export type JobResult<J extends Job = Job> = { ok: true; data: JobData<J>; route: RouteId } | JobFailureFor<J>
export type AccountJobId = "accountLabel" | "membership" | "playlists" | "ownedPlaylists" | "add" | "remove" | "addBatch" | "removeBatch" | "save" | "unsave" | "create" | "like" | "library"
export type AccountJob = JobOf<AccountJobId>
export type JobInvocation<J extends Job = Job> = {
  [K in J["kind"]]: K extends AccountJobId ? { job: J & JobOf<K>; acct: AccountKey } : { job: J & JobOf<K>; acct?: never }
}[J["kind"]]

type Fields = Record<string, Check>
const text: Check = value => typeof value === "string"
const nonempty: Check = value => typeof value === "string" && value.length > 0
const noData: Check = value => value === null
const finite: Check = value => typeof value === "number" && Number.isFinite(value)
function list(value: unknown, check: Check, min = 0, max = Infinity): value is unknown[] {
  return Array.isArray(value) && isJsonValue(value) && value.length >= min && value.length <= max && value.every(check)
}
function queueIds(value: unknown, min = 0): boolean {
  return list(value, isQueueItemId, min) && new Set(value).size === value.length
}
// Single-site bundles reject jobs for the other site before inspecting their fields.
// Tests and the background handle both sites. Extension pages only check playlist outcomes.
declare const __PP_JOB_SITE__: Site | "ui" | "all"
const allSites = typeof __PP_JOB_SITE__ === "undefined" || __PP_JOB_SITE__ === "all"
export const includesWwwJobs = allSites || __PP_JOB_SITE__ === "www"
export const includesMusicJobs = allSites || __PP_JOB_SITE__ === "music"
type JobsFor<S extends Site> = { [K in JobId]: (typeof jobSites)[K] extends S[] ? K : never }[JobId]
type UiWwwJob = "playlists" | "resolveChannel"
type SharedJob = Exclude<JobId, JobsFor<"www"> | JobsFor<"music">>
type DataGuard = (value: unknown, job: Job) => boolean

const inputFields: Partial<Record<JobId, Fields>> = {
  ...({
    account: {},
    accountLabel: {},
    membership: { videoId: isVideoId },
    create: { title: text, privacy: isPrivacy }
  } satisfies Record<SharedJob, Fields>),
  ...(includesWwwJobs || __PP_JOB_SITE__ === "ui"
    ? ({
        playlists: {},
        resolveChannel: { input: text }
      } satisfies Record<UiWwwJob, Fields>)
    : {}),
  ...(includesWwwJobs
    ? ({
        ownedPlaylists: {},
        add: { playlistId: isPlaylistId, videoId: isVideoId },
        remove: { playlistId: isPlaylistId, setVideoId: isSetVideoId },
        addBatch: { playlistId: isPlaylistId, videoIds: v => list(v, isVideoId, 1, 50) },
        removeBatch: { playlistId: isPlaylistId, setVideoIds: v => list(v, isSetVideoId, 1, 50) },
        channelOf: { videoId: isVideoId },
        videoInfo: {},
        queueAdd: { videoId: isVideoId },
        playingQueue: { operation: isQueueOperation },
        queueUndo: { listId: isQueueListId, setVideoId: isSetVideoId },
        queuePlayNext: { videoId: isVideoId },
        queueAddList: { videoIds: v => list(v, isVideoId, 1, 199) },
        openCardMenu: { videoId: isVideoId, at: v => objectShape(v, { x: finite, y: finite }) }
      } satisfies Record<Exclude<JobsFor<"www">, UiWwwJob>, Fields>)
    : {}),
  ...(includesMusicJobs
    ? ({
        save: { playlistId: isPlaylistId, videoId: isVideoId },
        unsave: { playlistId: isPlaylistId, setVideoId: isSetVideoId },
        itemInfo: {},
        queueInsert: { endpoint: isQueueInsertEndpoint, position: v => v === "next" || v === "end" },
        queueRemove: { id: isQueueItemId },
        queueRemoveIds: { ids: v => list(v, isQueueItemId) },
        queueMove: { id: isQueueItemId, to: v => v === "next" || v === "end" || integer(v) },
        queueReinsert: { videoId: isVideoId, index: integer },
        like: { endpoint: isLikeEndpoint },
        library: { endpoint: isLibraryEndpoint },
        navigate: { endpoint: isNavigationEndpoint },
        nowPlaying: {},
        castState: {}
      } satisfies Record<JobsFor<"music">, Fields>)
    : {})
}
export function isJob(value: unknown): value is Job {
  try {
    if (value === null || typeof value !== "object" || !isJsonValue(value) || Array.isArray(value) || !Object.hasOwn(value, "kind") || !isJobId(value.kind)) return false
    if (!inputFields[value.kind]) return false
    if (value.kind === "remove" || value.kind === "unsave")
      return objectShape(value, { kind: isJobId, playlistId: isPlaylistId, setVideoId: isSetVideoId }) || objectShape(value, { kind: isJobId, playlistId: isPlaylistId, videoId: isVideoId })
    if (!objectShape(value, { kind: isJobId, ...inputFields[value.kind] }, value.kind === "create" ? { videoId: isVideoId } : {})) return false
    if (!includesMusicJobs || value.kind !== "queueInsert") return true
    const endpoint = value.endpoint
    if (!isQueueInsertEndpoint(endpoint)) return false
    const body = endpoint.queueAddEndpoint
    return body !== null && typeof body === "object" && !Array.isArray(body) && body.queueInsertPosition === (value.position === "next" ? "INSERT_AFTER_CURRENT_VIDEO" : "INSERT_AT_END")
  } catch {
    return false
  }
}
export function isMembershipRow(value: unknown): value is MembershipRow {
  return objectShape(value, { id: isPlaylistId, title: text, contains: v => v === null || boolean(v) }, { privacy: isPrivacy, count: integer })
}
function playlistRow(value: unknown): boolean {
  return objectShape(value, { id: isPlaylistId, title: text }, { privacy: isPrivacy, count: integer, thumb: nonempty })
}
function batchEntry(value: unknown): boolean {
  return objectShape(value, { videoId: isVideoId, setVideoId: addedIdentity }) || objectShape(value, { videoId: isVideoId, failure: isJobFailure })
}
const addedIdentity: Check = value => value === null || isSetVideoId(value)
function removed(value: unknown, maximum: number): boolean {
  return objectShape(value, { removed: integer }) && typeof value.removed === "number" && value.removed <= maximum
}
const dataGuards: Partial<Record<JobId, DataGuard>> = {
  ...({
    account: v => objectShape(v, { signedIn: x => x === true, acct: isAccountKey }) || objectShape(v, { signedIn: x => x === false, acct: noData }),
    accountLabel: v => objectShape(v, { name: text }, { handle: text, avatar: nonempty }),
    membership: v => list(v, isMembershipRow),
    create: v => objectShape(v, { playlistId: isPlaylistId })
  } satisfies Record<SharedJob, DataGuard>),
  ...(includesWwwJobs || __PP_JOB_SITE__ === "ui"
    ? ({
        playlists: v => list(v, playlistRow),
        resolveChannel: v => objectShape(v, { channelId: isChannelId, title: text }, { handle: text })
      } satisfies Record<UiWwwJob, DataGuard>)
    : {}),
  ...(includesWwwJobs
    ? ({
        ownedPlaylists: v => list(v, isPlaylistId, 1) && new Set(v).size === v.length && v.includes("WL"),
        add: v => objectShape(v, { setVideoId: addedIdentity }),
        remove: noData,
        addBatch: (v, job) =>
          job.kind === "addBatch" &&
          objectShape(v, { results: x => list(x, batchEntry) }) &&
          Array.isArray(v.results) &&
          v.results.length === job.videoIds.length &&
          v.results.every((entry, index) => entry !== null && typeof entry === "object" && !Array.isArray(entry) && entry.videoId === job.videoIds[index]),
        removeBatch: (v, job) => job.kind === "removeBatch" && removed(v, job.setVideoIds.length),
        channelOf: v => objectShape(v, { channelId: noData }) || objectShape(v, { channelId: isChannelId }, { title: text, handle: text }),
        videoInfo: isVideoInfo,
        queueAdd: v =>
          objectShape(v, { confirmed: x => x === false, quiet: boolean }) ||
          objectShape(v, { confirmed: x => x === true, quiet: boolean }, { undo: x => objectShape(x, { listId: isQueueListId, setVideoId: isSetVideoId }) }),
        playingQueue: isQueueReceipt,
        queueUndo: noData,
        queuePlayNext: v => objectShape(v, { played: x => x === true }),
        queueAddList: (v, job) =>
          job.kind === "queueAddList" &&
          objectShape(v, { confirmed: boolean, count: integer }) &&
          typeof v.count === "number" &&
          v.count <= job.videoIds.length &&
          (!v.confirmed || v.count === job.videoIds.length),
        openCardMenu: noData
      } satisfies Record<Exclude<JobsFor<"www">, UiWwwJob>, DataGuard>)
    : {}),
  ...(includesMusicJobs
    ? ({
        save: v => objectShape(v, { setVideoId: addedIdentity }),
        unsave: noData,
        itemInfo: isItemInfo,
        queueInsert: v => objectShape(v, { ids: x => queueIds(x, 1) }),
        queueRemove: v => objectShape(v, { index: integer }),
        queueRemoveIds: (v, job) => job.kind === "queueRemoveIds" && removed(v, job.ids.length),
        queueMove: v => objectShape(v, { from: integer, moved: boolean }),
        queueReinsert: v => objectShape(v, { id: isQueueItemId }),
        like: noData,
        library: v => objectShape(v, { inLibrary: boolean }),
        navigate: v => objectShape(v, { navigated: x => x === true }),
        nowPlaying: v => v === null || isNowPlaying(v),
        castState: v => objectShape(v, { casting: boolean })
      } satisfies Record<JobsFor<"music">, DataGuard>)
    : {})
}
export function isJobDataFor<J extends Job>(job: J, value: unknown): value is JobData<J> {
  try {
    return isJob(job) && dataGuards[job.kind]?.(value, job) === true
  } catch {
    return false
  }
}
export function isJobResultFor<J extends Job>(job: J, value: unknown): value is JobResult<J> {
  try {
    return (
      isJob(job) &&
      (isJobFailureFor(job, value) ||
        objectShape(value, {
          ok: v => v === true,
          route: isRouteId,
          data: v => isJobDataFor(job, v)
        }))
    )
  } catch {
    return false
  }
}
export function isJobFailureFor<J extends Job>(job: J, value: unknown): value is JobFailureFor<J> {
  try {
    return isJob(job) && (isJobFailure(value) || (includesMusicJobs && job.kind === "nowPlaying" && isMusicAdFailure(value)))
  } catch {
    return false
  }
}
const accountJobs = {
  accountLabel: true,
  membership: true,
  playlists: true,
  ownedPlaylists: true,
  add: true,
  remove: true,
  addBatch: true,
  removeBatch: true,
  save: true,
  unsave: true,
  create: true,
  like: true,
  library: true
} satisfies Record<AccountJobId, true>
export function isJobInvocation(value: unknown): value is JobInvocation {
  try {
    if (!objectShape(value, { job: isJob }, { acct: isAccountKey }) || !isJob(value.job)) return false
    return Object.hasOwn(accountJobs, value.job.kind) === Object.hasOwn(value, "acct")
  } catch {
    return false
  }
}
const jobSites = {
  account: ["www", "music"],
  accountLabel: ["www", "music"],
  membership: ["www", "music"],
  playlists: ["www"],
  ownedPlaylists: ["www"],
  add: ["www"],
  remove: ["www"],
  addBatch: ["www"],
  removeBatch: ["www"],
  save: ["music"],
  unsave: ["music"],
  create: ["www", "music"],
  channelOf: ["www"],
  resolveChannel: ["www"],
  videoInfo: ["www"],
  queueAdd: ["www"],
  playingQueue: ["www"],
  queueUndo: ["www"],
  queuePlayNext: ["www"],
  queueAddList: ["www"],
  openCardMenu: ["www"],
  itemInfo: ["music"],
  queueInsert: ["music"],
  queueRemove: ["music"],
  queueRemoveIds: ["music"],
  queueMove: ["music"],
  queueReinsert: ["music"],
  like: ["music"],
  library: ["music"],
  navigate: ["music"],
  nowPlaying: ["music"],
  castState: ["music"]
} satisfies Record<JobId, readonly Site[]>
export function supportsJob(site: Site, job: JobId): boolean {
  if (!allSites && __PP_JOB_SITE__ !== "ui") return site === __PP_JOB_SITE__ && Object.hasOwn(inputFields, job)
  return jobSites[job].some(supported => supported === site)
}
