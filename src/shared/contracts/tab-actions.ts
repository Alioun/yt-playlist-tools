import type { ExplicitFailure, Outcome, ToastPlan } from "../rules/outcomes"
import { isAccountKey, isChannelId, isPlaylistId, isShortcutId, isVideoId, type AccountKey, type ChannelId, type PlaylistId, type ShortcutId, type VideoId } from "../model/validation"
import type { RpcContract } from "../rpc/rpc"
import { isNatural } from "../model/codec"
import { isDestinationExpectation, isSetupDestination, isDestinationAnswer, type DestinationAnswer, type DestinationExpectation, type SetupDestination } from "./first-run"
import { isMembershipRow, type MembershipRow, type PlaylistRow } from "./jobs"
import { objectShape } from "./object-shape"
import { isFeatureId, isPrivacy, isSite, type FeatureId, type Privacy, type Site } from "./vocabulary"
import { isThisVideo, type ThisVideo } from "./this-video"
import type { FilterChannelChange } from "./ui-pages"

/**
 * What a page asks the background to do for a user action (06 §6.8.2). The background resolves the tab's
 * account from its registry and refuses a request whose `acct` differs (ARC-ACC-49).
 */
export type UndoHandle = { readonly kind: "add" | "gather" | "remove"; readonly id: string }
/** `title` is the video's title when the page knows it, so Recent adds can name the video (DATA-52). */
export type TabAddRequest = { readonly site: Site; readonly video: VideoId; readonly title?: string } & (
  | { readonly via: "auto-add"; readonly playlists: readonly PlaylistId[]; readonly channel: ChannelId | null }
  | { readonly via: "shortcut"; readonly shortcut: ShortcutId }
  | { readonly via: "quick-save"; readonly opener: FeatureId }
  | { readonly via: "picker" | "choose-quick-save" | "choose-shortcut"; readonly opener: FeatureId; readonly playlist: PlaylistId }
)
export type TabRemoveRequest = {
  readonly site: Site
  readonly video: VideoId
  readonly playlist: PlaylistId
  readonly opener: FeatureId
  readonly tick: UndoHandle | null
}
type Ended = { readonly kind: "signed-out" | "no-tab" }
/** The titles of the playlists a report names, so the page's toast can name them (YT-ADD-23). They come from YouTube's latest answer, else the cache. */
export type PlaylistTitles = Readonly<Record<PlaylistId, string>>
export type TabAddReport =
  | {
      readonly kind: "report"
      readonly outcomes: Readonly<Record<PlaylistId, Outcome>>
      readonly toast: ToastPlan | null
      readonly feedback: boolean
      readonly undo: UndoHandle | null
      readonly titles: PlaylistTitles
    }
  | {
      readonly kind: "stopped"
      readonly outcomes: Readonly<Record<PlaylistId, Outcome>>
      readonly pending: readonly PlaylistId[]
      readonly feedback: boolean
      readonly toast: null
      readonly undo: null
      readonly titles: PlaylistTitles
    }
  | { readonly kind: "choose"; readonly once?: true }
  | Ended
export type TabRemoveReport =
  | {
      readonly kind: "removed"
      readonly playlist: PlaylistId
      readonly video: VideoId
      readonly feedback: boolean
      readonly toast: ToastPlan | null
      readonly undo: UndoHandle | null
      readonly titles: PlaylistTitles
    }
  | { readonly kind: "failed"; readonly failure: ExplicitFailure }
  | { readonly kind: "stopped"; readonly removed: boolean; readonly playlist: PlaylistId; readonly video: VideoId; readonly undo: null }
  | Ended
export type TabUndoReport =
  | { readonly kind: "undone" }
  | { readonly kind: "failed"; readonly completed: number; readonly of: number; readonly failure: ExplicitFailure; readonly toast: ToastPlan | null }
  | { readonly kind: "stopped"; readonly completed: number; readonly of: number }
  | { readonly kind: "expired" }
  | Ended
export type TabListing = { readonly rows: readonly PlaylistRow[]; readonly at: number }
/** The page picker's own device choices: Sort A–Z and the last visibility for new playlists (UI-PICK-10, UI-PICK-26). */
export type TabDeviceChange = { readonly field: "pickerSortAZ"; readonly value: boolean } | { readonly field: "newPlaylistVisibility"; readonly value: Privacy }
export type TabDeviceAnswer = { readonly kind: "confirmed" } | { readonly kind: "refused"; readonly reason: "private" | "invalid" | "unavailable" | "unconfirmed" }
/** `cached` answers a read without YouTube; `listed`, `noTab` and `failed` answer a refresh. */
export type TabPlaylists = { readonly kind: "cached"; readonly listing: TabListing | null } | { readonly kind: "listed"; readonly listing: TabListing } | { readonly kind: "noTab" | "failed" }
export type TabCreateFailure = "rateLimited" | "publicCap" | "noChannel" | "notAllowed" | "failed"
export type TabCreated = { readonly kind: "created"; readonly id: PlaylistId } | { readonly kind: "failed"; readonly reason: TabCreateFailure }
export type TabDestinations =
  | { readonly kind: "unreadable" }
  | {
      readonly kind: "read"
      readonly acct: AccountKey
      readonly live: boolean
      readonly quickSave: PlaylistId | null
      readonly shortcuts: Readonly<Record<string, PlaylistId | null>>
      readonly watchLater: readonly string[]
    }
export type TabDestinationChange = { readonly destination: SetupDestination; readonly expected: DestinationExpectation; readonly playlist: PlaylistId | null }
/** Watch progress at DATA-27's checkpoints. A private tab keeps its own and never sends these (DATA-28). */
export type TabProgress = { readonly len: number; readonly parts: readonly (readonly [number, number])[] }

type Pinned<T> = { readonly acct: AccountKey | null; readonly request: T }
/**
 * Settings at a feature's card: a failure toast's **Settings** names the playlist that's Missing or Full (YT-ADD-29,
 * YT-GT-33), and the watch-page menu's **Perchling settings** opens its own card (UI-YT-22). A not-working notice's
 * **Details** opens Diagnostics (UI-TOAST-15).
 */
export type TabSettingsTarget = { readonly feature: "auto-add" | "shortcuts" | "gather" | "watch-button"; readonly playlist?: PlaylistId } | { readonly section: "diagnostics" }
/** The watch-page menu's auto-add rows, as the tab's account: Don't auto-add this video, Pause, and this channel's chips (UI-YT-22). */
export type TabSkip = { readonly video: VideoId; readonly skip: boolean }
export type TabFilterChannel = Omit<FilterChannelChange, "acct">
export type TabMemoryAnswer = { readonly kind: "done" | "refused" }
/**
 * The second part of a YouTube Music picker's membership read (YM-PICK-6). The tab's own list carries no check marks,
 * so a YouTube tab on the same account supplies them. `need` lists the playlists still unchecked. It is null when the
 * tab's own list could not be read, and then YouTube's rows are the whole list.
 */
export type YouTubeChecks = { readonly need: readonly PlaylistId[] | null }
/** Without `youtube`, the tab's own list. */
export type TabMembershipRequest = { readonly video: VideoId; readonly youtube?: YouTubeChecks }
/** "noYouTubeTab": no YouTube tab is open on this account to ask, which is an expected limit. */
export type TabMembershipAnswer = { readonly kind: "read"; readonly rows: readonly MembershipRow[] } | { readonly kind: "noYouTubeTab" | "unreadable" }
export type TabActionMessages = {
  "tab.add": { payload: Pinned<TabAddRequest>; result: TabAddReport }
  "tab.remove": { payload: Pinned<TabRemoveRequest>; result: TabRemoveReport }
  "tab.undo": { payload: Pinned<UndoHandle>; result: TabUndoReport }
  "tab.release": { payload: { readonly handle: UndoHandle }; result: null }
  /** Loads the picker, the first job file, or missing enabled features in the requesting tab. */
  "tab.need": {
    payload: { readonly popovers: true } | { readonly jobs: true } | { readonly features: true; readonly until: number; readonly documentId: string }
    result: { readonly kind: "ok" | "failed" }
  }
  "tab.playlists": { payload: Pinned<{ readonly refresh: boolean }>; result: TabPlaylists }
  "tab.membership": { payload: Pinned<TabMembershipRequest>; result: TabMembershipAnswer }
  "tab.create": { payload: Pinned<{ readonly title: string; readonly privacy: Privacy; readonly video: VideoId | null }>; result: TabCreated }
  "tab.destinations": { payload: Pinned<null>; result: TabDestinations }
  "tab.destination": { payload: Pinned<TabDestinationChange>; result: DestinationAnswer }
  "tab.device": { payload: { readonly change: TabDeviceChange }; result: TabDeviceAnswer }
  "tab.settings": { payload: TabSettingsTarget; result: null }
  "tab.skip": { payload: Pinned<TabSkip>; result: TabMemoryAnswer }
  "tab.pause": { payload: Pinned<{ readonly paused: boolean }>; result: TabMemoryAnswer }
  "tab.filterChannel": { payload: Pinned<TabFilterChannel>; result: TabMemoryAnswer }
  /** A listed channel read with a new title or @handle, for the store to write back (YT-CF-10). */
  "tab.channelLabel": { payload: Pinned<{ readonly channel: TabChannelLabel }>; result: null }
}
export type TabChannelLabel = readonly [id: ChannelId, title: string, handle?: string]
/**
 * Auto-add's routes besides `tab.add`. YT-AA-41: only the first playback per browser session that can't be measured gets a toast.
 * A load names the tab, because Firefox leaves the tab out of a closing page's last save (DATA-27).
 * `tab.videoChanged` clears this tab's toolbar tick, sent once when the video it ticked for changes in-app (ARC-MOD-38).
 */
export type TabProgressMessages = {
  "tab.progress.load": { payload: Pinned<{ readonly video: VideoId }>; result: { readonly tab: number; readonly progress: TabProgress | null } | null }
  "tab.progress.save": { payload: Pinned<{ readonly video: VideoId; readonly progress: TabProgress; readonly tab?: number }>; result: null }
  "tab.cantMeasure": { payload: Pinned<null>; result: { readonly show: boolean } }
  "tab.videoChanged": { payload: Pinned<null>; result: null }
}

type Check = (value: unknown) => boolean
const bool: Check = value => typeof value === "boolean"
const count: Check = value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const oneOf =
  (...values: readonly unknown[]): Check =>
  value =>
    values.includes(value)
const nullable =
  (check: Check): Check =>
  value =>
    value === null || check(value)
const record = (value: unknown, entry: Check) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([key, item]) => isPlaylistId(key) && entry(item))
const playlists: Check = value => Array.isArray(value) && value.length <= 200 && value.every(isPlaylistId)
const kinded: Check = value => value !== null && typeof value === "object" && typeof Reflect.get(value, "kind") === "string"
const plan: Check = value => value !== null && typeof value === "object" && typeof Reflect.get(value, "tone") === "string" && kinded(Reflect.get(value, "message"))
export const TITLE_LIMIT = 1000
const title: Check = value => typeof value === "string" && value.length <= TITLE_LIMIT

export function isUndoHandle(value: unknown): value is UndoHandle {
  return objectShape(value, { kind: oneOf("add", "gather", "remove"), id: v => typeof v === "string" && v.length > 0 && v.length <= 200 })
}
export function isTabAddRequest(value: unknown): value is TabAddRequest {
  const base = { site: isSite, video: isVideoId },
    named = { title }
  return (
    objectShape(value, { ...base, via: oneOf("auto-add"), playlists, channel: nullable(isChannelId) }, named) ||
    objectShape(value, { ...base, via: oneOf("shortcut"), shortcut: isShortcutId }, named) ||
    objectShape(value, { ...base, via: oneOf("quick-save"), opener: isFeatureId }, named) ||
    objectShape(value, { ...base, via: oneOf("picker", "choose-quick-save", "choose-shortcut"), opener: isFeatureId, playlist: isPlaylistId }, named)
  )
}
export function isTabRemoveRequest(value: unknown): value is TabRemoveRequest {
  return objectShape(value, { site: isSite, video: isVideoId, playlist: isPlaylistId, opener: isFeatureId, tick: nullable(isUndoHandle) })
}
function pinned(request: Check): Check {
  return value => objectShape(value, { acct: nullable(isAccountKey), request })
}
const undo = nullable(isUndoHandle)
const titles: Check = value => record(value, item => typeof item === "string")
export function isTabAddReport(value: unknown): value is TabAddReport {
  return (
    objectShape(value, { kind: oneOf("report"), outcomes: v => record(v, kinded), toast: nullable(plan), feedback: bool, undo, titles }) ||
    objectShape(value, { kind: oneOf("stopped"), outcomes: v => record(v, kinded), pending: playlists, feedback: bool, toast: v => v === null, undo: v => v === null, titles }) ||
    objectShape(value, { kind: oneOf("choose") }, { once: oneOf(true) }) ||
    objectShape(value, { kind: oneOf("signed-out", "no-tab") })
  )
}
export function isTabRemoveReport(value: unknown): value is TabRemoveReport {
  return (
    objectShape(value, { kind: oneOf("removed"), playlist: isPlaylistId, video: isVideoId, feedback: bool, toast: nullable(plan), undo, titles }) ||
    objectShape(value, { kind: oneOf("failed"), failure: v => typeof v === "string" }) ||
    objectShape(value, { kind: oneOf("stopped"), removed: bool, playlist: isPlaylistId, video: isVideoId, undo: v => v === null }) ||
    objectShape(value, { kind: oneOf("signed-out", "no-tab") })
  )
}
export function isTabUndoReport(value: unknown): value is TabUndoReport {
  return (
    objectShape(value, { kind: oneOf("failed"), completed: count, of: count, failure: v => typeof v === "string", toast: nullable(plan) }) ||
    objectShape(value, { kind: oneOf("stopped"), completed: count, of: count }) ||
    objectShape(value, { kind: oneOf("undone", "expired", "signed-out", "no-tab") })
  )
}
function isRow(value: unknown): value is PlaylistRow {
  return objectShape(value, { id: isPlaylistId, title: v => typeof v === "string" }, { privacy: isPrivacy, count, thumb: v => typeof v === "string" })
}
function isListing(value: unknown): value is TabListing {
  return objectShape(value, { rows: v => Array.isArray(v) && v.every(isRow), at: count })
}
export function isTabPlaylists(value: unknown): value is TabPlaylists {
  return (
    objectShape(value, { kind: oneOf("cached"), listing: nullable(isListing) }) ||
    objectShape(value, { kind: oneOf("listed"), listing: isListing }) ||
    objectShape(value, { kind: oneOf("noTab", "failed") })
  )
}
export function isYouTubeChecks(value: unknown): value is YouTubeChecks {
  return objectShape(value, { need: nullable(v => Array.isArray(v) && v.length <= 5000 && v.every(isPlaylistId)) })
}
export function isTabCreated(value: unknown): value is TabCreated {
  return (
    objectShape(value, { kind: oneOf("created"), id: isPlaylistId }) || objectShape(value, { kind: oneOf("failed"), reason: oneOf("rateLimited", "publicCap", "noChannel", "notAllowed", "failed") })
  )
}

const isMemoryAnswer = (v: unknown): v is TabMemoryAnswer => objectShape(v, { kind: oneOf("done", "refused") })
const label = (v: unknown) => typeof v === "string" && v.length <= 1000
function isTabFilterChannel(value: unknown): value is TabFilterChannel {
  return objectShape(value, {
    playlist: isPlaylistId,
    action: oneOf("list", "unlist"),
    mode: v => v === null || v === "allow" || v === "deny",
    clearListed: bool,
    channel: v => Array.isArray(v) && (v.length === 2 || v.length === 3) && isChannelId(v[0]) && label(v[1]) && (v.length === 2 || label(v[2])),
    expectedGeneration: v => v === null || (typeof v === "string" && v.length > 0 && v.length <= 128)
  })
}
export const tabActionContract: RpcContract<TabActionMessages> = {
  "tab.add": { payload: (v): v is TabActionMessages["tab.add"]["payload"] => pinned(isTabAddRequest)(v), result: isTabAddReport, timeoutMs: 60_000 },
  "tab.remove": { payload: (v): v is TabActionMessages["tab.remove"]["payload"] => pinned(isTabRemoveRequest)(v), result: isTabRemoveReport, timeoutMs: 60_000 },
  "tab.undo": { payload: (v): v is TabActionMessages["tab.undo"]["payload"] => pinned(isUndoHandle)(v), result: isTabUndoReport, timeoutMs: 60_000 },
  "tab.release": { payload: (v): v is TabActionMessages["tab.release"]["payload"] => objectShape(v, { handle: isUndoHandle }), result: (v): v is null => v === null, timeoutMs: 2_000 },
  "tab.need": {
    payload: (v): v is TabActionMessages["tab.need"]["payload"] =>
      objectShape(v, { popovers: oneOf(true) }) ||
      objectShape(v, { jobs: oneOf(true) }) ||
      objectShape(v, { features: oneOf(true), until: n => typeof n === "number" && Number.isSafeInteger(n) && n > 0, documentId: id => typeof id === "string" && id.length > 0 && id.length <= 128 }),
    result: (v): v is TabActionMessages["tab.need"]["result"] => objectShape(v, { kind: oneOf("ok", "failed") }),
    timeoutMs: 5_000
  },
  "tab.playlists": { payload: (v): v is TabActionMessages["tab.playlists"]["payload"] => pinned(r => objectShape(r, { refresh: bool }))(v), result: isTabPlaylists, timeoutMs: 45_000 },
  "tab.membership": {
    payload: (v): v is TabActionMessages["tab.membership"]["payload"] => pinned(r => objectShape(r, { video: isVideoId }, { youtube: isYouTubeChecks }))(v),
    result: (v): v is TabMembershipAnswer =>
      objectShape(v, { kind: oneOf("read"), rows: r => Array.isArray(r) && r.length <= 5000 && r.every(isMembershipRow) }) || objectShape(v, { kind: oneOf("noYouTubeTab", "unreadable") }),
    timeoutMs: 45_000
  },
  "tab.create": {
    payload: (v): v is TabActionMessages["tab.create"]["payload"] => pinned(r => objectShape(r, { title, privacy: isPrivacy, video: nullable(isVideoId) }))(v),
    result: isTabCreated,
    timeoutMs: 45_000
  },
  "tab.destinations": {
    payload: (v): v is TabActionMessages["tab.destinations"]["payload"] => pinned(r => r === null)(v),
    result: (v): v is TabDestinations =>
      objectShape(v, { kind: oneOf("unreadable") }) ||
      objectShape(v, {
        kind: oneOf("read"),
        acct: isAccountKey,
        live: bool,
        quickSave: nullable(isPlaylistId),
        watchLater: value => Array.isArray(value) && value.every(isShortcutId),
        shortcuts: value => value !== null && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([key, target]) => isShortcutId(key) && nullable(isPlaylistId)(target))
      }),
    timeoutMs: 15_000
  },
  "tab.destination": {
    payload: (v): v is TabActionMessages["tab.destination"]["payload"] =>
      pinned(r =>
        objectShape(r, {
          destination: isSetupDestination,
          expected: isDestinationExpectation,
          playlist: nullable(isPlaylistId)
        })
      )(v),
    result: isDestinationAnswer,
    timeoutMs: 15_000
  },
  "tab.channelLabel": {
    payload: (v): v is TabActionMessages["tab.channelLabel"]["payload"] => pinned(r => objectShape(r, { channel: isTabChannelLabel }))(v),
    result: (v): v is null => v === null,
    timeoutMs: 8_000
  },
  "tab.settings": {
    payload: (v): v is TabSettingsTarget =>
      objectShape(v, { feature: oneOf("auto-add", "shortcuts", "gather", "watch-button") }, { playlist: isPlaylistId }) || objectShape(v, { section: oneOf("diagnostics") }),
    result: (v): v is null => v === null,
    timeoutMs: 2_000
  },
  "tab.skip": { payload: (v): v is TabActionMessages["tab.skip"]["payload"] => pinned(r => objectShape(r, { video: isVideoId, skip: bool }))(v), result: isMemoryAnswer, timeoutMs: 8_000 },
  "tab.pause": { payload: (v): v is TabActionMessages["tab.pause"]["payload"] => pinned(r => objectShape(r, { paused: bool }))(v), result: isMemoryAnswer, timeoutMs: 8_000 },
  "tab.filterChannel": { payload: (v): v is TabActionMessages["tab.filterChannel"]["payload"] => pinned(isTabFilterChannel)(v), result: isMemoryAnswer, timeoutMs: 12_000 },
  "tab.device": {
    payload: (v): v is TabActionMessages["tab.device"]["payload"] => objectShape(v, { change: isTabDeviceChange }),
    result: (v): v is TabDeviceAnswer => objectShape(v, { kind: oneOf("confirmed") }) || objectShape(v, { kind: oneOf("refused"), reason: oneOf("private", "invalid", "unavailable", "unconfirmed") }),
    timeoutMs: 8_000
  }
}
function isTabChannelLabel(value: unknown): value is TabChannelLabel {
  return Array.isArray(value) && (value.length === 2 || value.length === 3) && isChannelId(value[0]) && title(value[1]) && (value.length === 2 || title(value[2]))
}
export function isTabDeviceChange(value: unknown): value is TabDeviceChange {
  return objectShape(value, { field: oneOf("pickerSortAZ"), value: bool }) || objectShape(value, { field: oneOf("newPlaylistVisibility"), value: isPrivacy })
}

/**
 * A gather toast's Undo, sent from the tab the gather saved from (UI-TOAST-17, YT-GT-21). The answer is the toast's next
 * line, or null when Undo worked, which closes the toast.
 */
export type GatherToastLine = { readonly text: string; readonly tone: "confirmation" | "failure" }
export type TabGatherMessages = {
  "tab.gatherUndo": { payload: { readonly acct: AccountKey | null; readonly request: { readonly id: string } }; result: GatherToastLine | null }
}
const gatherId = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 200
const toastText = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 2_000
export function isGatherToastLine(value: unknown): value is GatherToastLine {
  return objectShape(value, { text: toastText, tone: oneOf("confirmation", "failure") })
}
export const tabGatherContract: RpcContract<TabGatherMessages> = {
  "tab.gatherUndo": {
    payload: (v): v is TabGatherMessages["tab.gatherUndo"]["payload"] => pinned(r => objectShape(r, { id: gatherId }))(v),
    result: (v): v is GatherToastLine | null => v === null || isGatherToastLine(v),
    timeoutMs: 60_000
  }
}

const position = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0
const part: Check = value => Array.isArray(value) && value.length === 2 && position(value[0]) && position(value[1]) && value[1] > value[0]
export function isTabProgress(value: unknown): value is TabProgress {
  return objectShape(value, { len: v => typeof v === "number" && Number.isFinite(v) && v > 0, parts: v => Array.isArray(v) && v.length <= 1_000 && v.every(part) })
}
export const tabProgressContract: RpcContract<TabProgressMessages> = {
  "tab.progress.load": {
    payload: (v): v is TabProgressMessages["tab.progress.load"]["payload"] => pinned(r => objectShape(r, { video: isVideoId }))(v),
    result: (v): v is TabProgressMessages["tab.progress.load"]["result"] => v === null || objectShape(v, { tab: isNatural, progress: p => p === null || isTabProgress(p) }),
    timeoutMs: 5_000
  },
  "tab.progress.save": {
    payload: (v): v is TabProgressMessages["tab.progress.save"]["payload"] => pinned(r => objectShape(r, { video: isVideoId, progress: isTabProgress }, { tab: isNatural }))(v),
    result: (v): v is null => v === null,
    timeoutMs: 5_000
  },
  "tab.cantMeasure": {
    payload: (v): v is TabProgressMessages["tab.cantMeasure"]["payload"] => pinned(r => r === null)(v),
    result: (v): v is { readonly show: boolean } => objectShape(v, { show: bool }),
    timeoutMs: 5_000
  },
  "tab.videoChanged": { payload: (v): v is TabProgressMessages["tab.videoChanged"]["payload"] => pinned(r => r === null)(v), result: (v): v is null => v === null, timeoutMs: 5_000 }
}

/**
 * What the background asks of a tab it acted in for keys from any tab and the browser's menu (YT-ANY-06,
 * YT-BM-04): show an add's answer as that tab's toast, or open the picker there.
 */
export type TabAskMessages = {
  "bg.toast": { payload: { readonly answer: TabAddReport; readonly video: VideoId; readonly title: string | null; readonly opener: FeatureId }; result: null }
  "bg.picker": { payload: { readonly video: VideoId; readonly title: string | null; readonly choose: boolean; readonly opener: FeatureId }; result: { readonly kind: "opened" | "failed" } }
  /** A gather's result in the tab it saved from (UI-TOAST-17). An automatic gather's toast is one the user didn't ask for. */
  "bg.gatherToast": { payload: GatherToastLine & { readonly auto: boolean; readonly undo: string | null; readonly settings?: PlaylistId }; result: null }
  /** A YouTube Music key from any tab: save or like the playing song here, as its Save or Like key would (YM-ANY-2, YM-ANY-3). */
  "bg.music": { payload: { readonly action: "save" | "like"; readonly feedback: boolean }; result: MusicAskAnswer }
  /** What a feature exposes about this tab: auto-add's view of the playing video, for the popup's This video (06 §6.8.2). */
  "bg.query": { payload: { readonly name: "auto-add"; readonly channel?: false }; result: ThisVideo | null }
  /**
   * Check now asks before and after its reads: send the waiting health reports now, and once the background has answered
   * for them, say how many batches this page has lost so far. `null` when the page can't say (HEALTH-23).
   */
  "bg.health": { payload: Record<never, never>; result: number | null }
}
/** `done` is the ✓ and `failed` the ✕ on the toolbar icon; `text` is the answer's tooltip (YM-ANY-4). */
export type MusicAskAnswer = { readonly kind: "done" | "failed"; readonly text: string | null }
export const tabAskContract: RpcContract<TabAskMessages> = {
  "bg.toast": {
    payload: (v): v is TabAskMessages["bg.toast"]["payload"] => objectShape(v, { answer: isTabAddReport, video: isVideoId, title: nullable(title), opener: isFeatureId }),
    result: (v): v is null => v === null,
    timeoutMs: 2_000
  },
  "bg.picker": {
    payload: (v): v is TabAskMessages["bg.picker"]["payload"] => objectShape(v, { video: isVideoId, title: nullable(title), choose: bool, opener: isFeatureId }),
    result: (v): v is TabAskMessages["bg.picker"]["result"] => objectShape(v, { kind: oneOf("opened", "failed") }),
    timeoutMs: 8_000
  },
  "bg.gatherToast": {
    payload: (v): v is TabAskMessages["bg.gatherToast"]["payload"] =>
      objectShape(v, { text: toastText, tone: oneOf("confirmation", "failure"), auto: bool, undo: v => v === null || gatherId(v) }, { settings: isPlaylistId }),
    result: (v): v is null => v === null,
    timeoutMs: 2_000
  },
  "bg.music": {
    payload: (v): v is TabAskMessages["bg.music"]["payload"] => objectShape(v, { action: oneOf("save", "like"), feedback: bool }),
    result: (v): v is MusicAskAnswer => objectShape(v, { kind: oneOf("done", "failed"), text: nullable(title) }),
    timeoutMs: 30_000
  },
  "bg.query": {
    payload: (v): v is TabAskMessages["bg.query"]["payload"] => objectShape(v, { name: oneOf("auto-add") }, { channel: v => v === false }),
    result: (v): v is ThisVideo | null => v === null || isThisVideo(v),
    timeoutMs: 8_000
  },
  "bg.health": {
    payload: (v): v is TabAskMessages["bg.health"]["payload"] => objectShape(v, {}),
    result: (v): v is number | null => v === null || (Number.isSafeInteger(v) && (v as number) >= 0),
    timeoutMs: 8_000
  }
}
