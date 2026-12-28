import {
  isAddToPlaylistEndpoint,
  isItemInfo,
  isLibraryEndpoint,
  isLikeEndpoint,
  isMusicType,
  isNavigationEndpoint,
  isPageType,
  isQueueInsertEndpoint,
  isRemoveFromQueueEndpoint,
  isMusicAdFailure,
  isStreamData,
  isVideoInfo
} from "../shared/contracts"
import type { ItemEndpoints, ItemInfo, ItemKind, ItemType, JobDataById, MusicAdEvidence, MusicAdFailure, NavData, NowPlaying, PlayerData, QueueData, VideoInfo } from "../shared/contracts"
import { isChannelId, isVideoId } from "../shared/model/validation"

export function field(value: unknown, ...keys: string[]): unknown {
  let current = value
  for (const key of keys) {
    if (current === null || typeof current !== "object" || !(key in current)) return undefined
    current = Reflect.get(current, key)
  }
  return current
}
function list(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}
function text(value: unknown): string | undefined {
  if (typeof value === "string") return value
  const simple = field(value, "simpleText")
  if (typeof simple === "string") return simple
  const runs = list(field(value, "runs"))
  if (!runs || !runs.every(run => typeof field(run, "text") === "string")) return undefined
  return runs.map(run => field(run, "text")).join("")
}
function duration(value: unknown): number | null | undefined {
  if (value === null) return null
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  return value
}
function seconds(value: unknown): number | null | undefined {
  if (typeof value === "string" && /^[0-9]+(?:\.[0-9]+)?$/.test(value)) return duration(Number(value))
  return duration(value)
}

export type Navigation = {
  pageType: NavData["pageType"]
  navigation: NavData["navigation"]
  ad: boolean
  response: unknown
}

export function parseNavigation(raw: unknown): Navigation | undefined {
  const pageType = field(raw, "pageType") ?? field(raw, "pageData", "page")
  if (!isPageType(pageType)) return undefined
  const endpoint = field(raw, "endpoint") ?? raw
  const watch = field(endpoint, "watchEndpoint")
  const reel = field(endpoint, "reelWatchEndpoint")
  if (watch !== undefined && reel !== undefined) return undefined
  const id = field(reel ?? watch, "videoId")
  if (watch !== undefined || reel !== undefined) {
    if (!isVideoId(id)) return undefined
    const ad = field(reel, "adClientParams", "isAd")
    if (ad !== undefined && typeof ad !== "boolean") return undefined
    return { pageType, navigation: { kind: reel !== undefined ? "shorts" : "watch", videoId: id }, ad: ad === true, response: field(raw, "response", "playerResponse") ?? field(raw, "playerResponse") }
  }
  return { pageType, navigation: { kind: "other" }, ad: false, response: undefined }
}

export function parseVideoResponse(raw: unknown, kind: VideoInfo["kind"]): VideoInfo | undefined {
  const details = field(raw, "videoDetails")
  const title = field(details, "title")
  const videoId = field(details, "videoId")
  const rawLength = field(details, "lengthSeconds")
  const length = rawLength === undefined ? null : seconds(rawLength)
  const value = { videoId, title, length, kind }
  return isVideoInfo(value) ? value : undefined
}

export function parseChannel(raw: unknown, videoId: unknown): JobDataById["channelOf"] | undefined {
  const details = field(raw, "videoDetails")
  if (field(details, "videoId") !== videoId) return undefined
  const channelId = field(details, "channelId")
  if (!isChannelId(channelId)) return undefined
  const title = field(details, "author")
  return { channelId, ...(typeof title === "string" ? { title } : {}) }
}

function targetEndpoint(raw: unknown): Pick<VideoInfo, "videoId" | "kind"> | undefined {
  if (
    raw === null ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    field(raw, "browseEndpoint") !== undefined ||
    field(raw, "watchPlaylistEndpoint") !== undefined ||
    field(raw, "adClientParams") !== undefined
  )
    return undefined
  const watch = field(raw, "watchEndpoint"),
    reel = field(raw, "reelWatchEndpoint")
  if ((watch === undefined) === (reel === undefined)) return undefined
  const body = reel ?? watch
  if (field(body, "adClientParams") !== undefined || (field(body, "isAd") !== undefined && field(body, "isAd") !== false)) return undefined
  const videoId = field(body, "videoId")
  return isVideoId(videoId) ? { videoId, kind: reel === undefined ? "video" : "short" } : undefined
}

function sameTargetIdentity(raw: unknown, identity: Pick<VideoInfo, "videoId" | "kind">): boolean {
  for (const key of ["videoId", "contentId"]) {
    const candidate = field(raw, key)
    if (candidate !== undefined && candidate !== identity.videoId) return false
  }
  const navigation = field(raw, "navigationEndpoint")
  if (navigation !== undefined) {
    const parsed = targetEndpoint(navigation)
    if (!parsed || parsed.videoId !== identity.videoId || parsed.kind !== identity.kind) return false
  }
  return true
}

export function parseTargetVideo(raw: unknown): VideoInfo | undefined {
  if (
    raw === null ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    (field(raw, "isAd") !== undefined && field(raw, "isAd") !== false) ||
    ["adClientParams", "adSlotRenderer", "promotedSparklesWebRenderer", "browseEndpoint", "watchPlaylistEndpoint"].some(key => field(raw, key) !== undefined)
  )
    return undefined
  const lockup = field(raw, "metadata", "lockupMetadataViewModel")
  const shorts = field(raw, "overlayMetadata")
  const contentType = field(raw, "contentType")
  const modern =
    lockup !== undefined ||
    shorts !== undefined ||
    contentType !== undefined ||
    field(raw, "contentId") !== undefined ||
    field(raw, "rendererContext") !== undefined ||
    field(raw, "onTap") !== undefined
  if (modern) {
    if (lockup !== undefined && shorts !== undefined) return undefined
    if (contentType !== undefined && contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return undefined
    let identity: Pick<VideoInfo, "videoId" | "kind"> | undefined
    let title: unknown
    if (lockup !== undefined && contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
      identity = targetEndpoint(field(raw, "rendererContext", "commandContext", "onTap", "innertubeCommand"))
      if (!identity || !isVideoId(field(raw, "contentId"))) return undefined
      title = field(lockup, "title", "content")
      if (field(raw, "onTap") !== undefined) return undefined
    } else if (shorts !== undefined && lockup === undefined) {
      identity = targetEndpoint(field(raw, "onTap", "innertubeCommand"))
      if (identity?.kind !== "short" || field(raw, "rendererContext") !== undefined) return undefined
      title = field(shorts, "primaryText", "content")
    } else return undefined
    if (!identity || !sameTargetIdentity(raw, identity) || typeof title !== "string" || !title.trim()) return undefined
    const rawLength = field(raw, "lengthSeconds")
    const value = { ...identity, title, length: rawLength === undefined ? null : seconds(rawLength) }
    return isVideoInfo(value) ? value : undefined
  }
  const endpoint = field(raw, "navigationEndpoint")
  const identity = endpoint === undefined ? undefined : targetEndpoint(endpoint)
  if (endpoint !== undefined && !identity) return undefined
  const videoId = field(raw, "videoId") ?? identity?.videoId
  if (identity && videoId !== identity.videoId) return undefined
  const title = text(field(raw, "title"))
  const length = field(raw, "lengthSeconds") === undefined ? null : seconds(field(raw, "lengthSeconds"))
  const value = { videoId, title, length, kind: identity?.kind ?? "video" }
  return isVideoInfo(value) ? value : undefined
}

export function parsePlayer(args: { raw: unknown; navigation: Navigation | undefined; player: "watch" | "shorts"; at: number }): PlayerData | undefined {
  const { raw, navigation, player, at } = args
  const before = field(raw, "passed")
  const passed = typeof before === "number" ? { passed: before } : {}
  if (field(raw, "adShowing") === true || field(raw, "adActive") === true || (player === "shorts" && navigation?.ad === true) || field(raw, "presentingPlayerType") === 2) {
    const value = { ad: true, at, player, ...passed }
    return isStreamData("player", value) ? value : undefined
  }
  const response = field(raw, "response") ?? (player === "shorts" ? navigation?.response : undefined)
  const videoId = field(raw, "videoData", "video_id") ?? (player === "shorts" ? field(response, "videoDetails", "videoId") : undefined)
  if (!isVideoId(videoId)) return undefined
  if (navigation?.navigation.kind === "watch" || navigation?.navigation.kind === "shorts") {
    if (navigation.navigation.videoId !== videoId || (player === "shorts") !== (navigation.navigation.kind === "shorts")) return undefined
  } else if (player !== "watch" || !navigation || field(raw, "miniplayer") !== true) return undefined
  if (field(response, "videoDetails", "videoId") !== videoId) return undefined
  const details = field(response, "videoDetails")
  const flags = ["isPostLiveDvr", "isLive", "isUpcoming", "isLiveContent"]
  if (flags.some(key => field(details, key) !== undefined && typeof field(details, key) !== "boolean")) return undefined
  const rawListed = field(details, "lengthSeconds")
  const listedLength = rawListed === undefined ? null : seconds(rawListed)
  const rawLength = field(raw, "duration") ?? (player === "shorts" ? field(raw, "video", "duration") : undefined)
  const len = rawLength === undefined || rawLength === null ? null : duration(rawLength)
  const pos = field(raw, "currentTime") ?? (player === "shorts" ? field(raw, "video", "currentTime") : undefined)
  const rate = field(raw, "video", "playbackRate")
  const paused = field(raw, "video", "paused")
  const seeking = field(raw, "video", "seeking")
  const clip = field(response, "clipConfig")
  if (clip !== undefined && clip !== null) {
    const start = field(clip, "startTimeMs"),
      end = field(clip, "endTimeMs")
    if (typeof start !== "number" || !Number.isFinite(start) || start < 0 || typeof end !== "number" || !Number.isFinite(end) || end <= start) return undefined
  }
  const kids = field(response, "playabilityStatus", "miniplayer", "miniplayerRenderer", "playbackMode") === "PLAYBACK_MODE_PAUSED_ONLY"
  const value = {
    ad: false,
    at,
    player,
    videoId,
    pos,
    len,
    listedLength,
    rate,
    playing: typeof paused === "boolean" ? !paused : undefined,
    seeking,
    content: clip !== undefined && clip !== null ? "clip" : kids ? "made-for-kids" : "video",
    isPostLiveDvr: field(details, "isPostLiveDvr") === true,
    isLive: field(details, "isLive") === true,
    isUpcoming: field(details, "isUpcoming") === true,
    isLiveContent: field(details, "isLiveContent") === true,
    ...passed
  }
  return isStreamData("player", value) ? value : undefined
}

export function queueRenderer(item: unknown): unknown {
  return field(item, "playlistPanelVideoRenderer") ?? field(item, "playlistPanelVideoWrapperRenderer", "primaryRenderer", "playlistPanelVideoRenderer")
}
export function parseQueue(raw: unknown): QueueData | undefined {
  const items = list(raw)?.map(queueRenderer)
  if (!items) return undefined
  const ids = items.map(item => field(item, "navigationEndpoint", "watchEndpoint", "index"))
  const value = { ids }
  return isStreamData("queue", value) ? value : undefined
}

export function parseMusicPlayback(args: { metadata: unknown; player: unknown; queue: unknown }): NowPlaying | null | MusicAdFailure | undefined {
  const { metadata, player, queue } = args
  if (player !== undefined && (player === null || typeof player !== "object" || Array.isArray(player))) return undefined
  for (const key of ["adShowing", "adActive"]) {
    const value = field(player, key)
    if (value !== undefined && typeof value !== "boolean") return undefined
  }
  const presenting = field(player, "presentingPlayerType")
  if (presenting !== undefined && (typeof presenting !== "number" || !Number.isSafeInteger(presenting) || presenting < 0)) return undefined
  if (presenting !== undefined && presenting !== 0 && presenting !== 1 && presenting !== 2) return undefined
  const evidence: MusicAdEvidence | undefined =
    field(player, "adShowing") === true ? "adShowing" : field(player, "adActive") === true ? "adActive" : presenting === 2 ? "presentingPlayerType" : undefined
  const items = list(queue)?.map(queueRenderer)
  const selected = items?.filter(item => field(item, "selected") === true)
  if (!evidence && metadata === null && items?.length === 0 && field(player, "videoData") === undefined) return null
  const fallback = selected?.length === 1 ? selected[0] : undefined
  const primaryId = field(player, "videoData", "video_id")
  const fallbackId = field(fallback, "navigationEndpoint", "watchEndpoint", "videoId")
  const videoId = primaryId ?? fallbackId
  if (!isVideoId(videoId) || (fallback !== undefined && primaryId !== undefined && fallbackId !== primaryId)) return undefined
  const pos = field(player, "video", "currentTime")
  const rawLen = field(player, "video", "duration")
  const len = rawLen === null ? null : duration(rawLen)
  if (evidence) {
    const responseId = field(player, "response", "videoDetails", "videoId")
    if (
      !items ||
      !parseQueue(queue) ||
      items.some(item => item === null || typeof item !== "object" || Array.isArray(item) || (field(item, "selected") !== undefined && typeof field(item, "selected") !== "boolean")) ||
      (selected && selected.length > 1) ||
      metadata === undefined ||
      (metadata !== null && (typeof metadata !== "object" || Array.isArray(metadata) || typeof field(metadata, "title") !== "string" || typeof field(metadata, "artist") !== "string")) ||
      (responseId !== undefined && responseId !== videoId) ||
      typeof pos !== "number" ||
      !Number.isFinite(pos) ||
      pos < 0 ||
      len === undefined ||
      typeof field(player, "video", "paused") !== "boolean"
    )
      return undefined
    return { ok: false, reason: "unavailable", detail: { kind: "music-ad", evidence } }
  }
  const metadataTitle = field(metadata, "title"),
    metadataArtist = field(metadata, "artist")
  const hasMetadata = typeof metadataTitle === "string" && typeof metadataArtist === "string"
  const title = hasMetadata ? metadataTitle : text(field(fallback, "title"))
  const artist = hasMetadata ? metadataArtist : text(field(fallback, "longBylineText"))
  const album = hasMetadata ? field(metadata, "album") : undefined
  const artwork = hasMetadata ? list(field(metadata, "artwork")) : undefined
  let largest: { src: string; area: number } | undefined
  for (const art of artwork ?? []) {
    const src = field(art, "src"),
      sizes = field(art, "sizes")
    if (typeof src !== "string" || !src || typeof sizes !== "string") continue
    let area = 0
    for (const size of sizes.split(/\s+/)) {
      const match = /^([0-9]+)x([0-9]+)$/.exec(size)
      if (match) {
        const next = Number(match[1]) * Number(match[2])
        if (Number.isSafeInteger(next)) area = Math.max(area, next)
      }
    }
    if (!largest || area > largest.area) largest = { src, area }
  }
  const value = { videoId, title, artist, pos, len, ...(typeof album === "string" && album ? { album } : {}), ...(largest ? { artwork: largest.src } : {}) }
  return isStreamData("nowPlaying", value) ? value : undefined
}

export function parseNowPlaying(args: Parameters<typeof parseMusicPlayback>[0]): NowPlaying | null | undefined {
  const result = parseMusicPlayback(args)
  return isMusicAdFailure(result) ? undefined : result
}

const podcastEpisode = "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"
function watchType(endpoint: unknown) {
  return field(endpoint, "watchEndpoint", "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType")
}
function itemType(raw: unknown): { kind: ItemKind; type: ItemType } | undefined {
  const endpoint = field(raw, "navigationEndpoint")
  if (endpoint !== undefined && !isNavigationEndpoint(endpoint)) return undefined
  const music = field(raw, "musicVideoType") ?? watchType(endpoint)
  if (isMusicType(music)) {
    const kinds: Record<string, ItemKind> = {
      MUSIC_VIDEO_TYPE_ATV: "song",
      MUSIC_VIDEO_TYPE_OMV: "video",
      MUSIC_VIDEO_TYPE_UGC: "video",
      [podcastEpisode]: "episode",
      MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK: "upload"
    }
    const kind = kinds[music]
    return kind ? { kind, type: { kind: "music-video", musicVideoType: music } } : undefined
  }
  const pageType = field(endpoint, "browseEndpoint", "browseEndpointContextSupportedConfigs", "browseEndpointContextMusicConfig", "pageType")
  if (!isPageType(pageType)) return undefined
  const kinds: Record<string, ItemKind> = {
    MUSIC_PAGE_TYPE_ALBUM: "album",
    MUSIC_PAGE_TYPE_PLAYLIST: "playlist",
    MUSIC_PAGE_TYPE_ARTIST: "artist"
  }
  const kind = kinds[pageType]
  return kind ? { kind, type: { kind: "browse", pageType } } : undefined
}

function episodeItem(raw: unknown, title: unknown, play: unknown, menu: unknown) {
  const videoId = field(play, "watchEndpoint", "videoId")
  if (!raw || typeof raw !== "object" || !isNavigationEndpoint(play) || !isVideoId(videoId)) return undefined
  if ((field(raw, "musicVideoType") ?? podcastEpisode) !== podcastEpisode) return undefined
  for (const id of [field(raw, "videoId"), field(raw, "playlistItemData", "videoId")]) {
    if (id !== undefined && id !== videoId) return undefined
  }
  const links = [field(raw, "navigationEndpoint"), ...(list(field(title, "runs")) ?? []).map(run => field(run, "navigationEndpoint"))]
  for (const link of links) {
    if (link === undefined) continue
    if (!isNavigationEndpoint(link)) return undefined
    if (field(link, "watchEndpoint", "videoId") !== videoId && field(link, "browseEndpoint", "browseId") !== `MPED${videoId}`) return undefined
  }
  return { ...raw, title, videoId, navigationEndpoint: play, menu }
}

/**
 * A list row (musicResponsiveListItemRenderer) has no title of its own. Its first column holds the title, and a
 * song's title run, or else its play button, holds the watch endpoint. The row names its video in playlistItemData.
 */
function listRow(raw: unknown, play: unknown): unknown {
  const columns = list(field(raw, "flexColumns"))
  if (!columns || typeof raw !== "object" || raw === null || field(raw, "title") !== undefined) return raw
  const title = field(columns[0], "musicResponsiveListItemFlexColumnRenderer", "text")
  const run = list(field(title, "runs"))?.find(entry => field(entry, "navigationEndpoint") !== undefined)
  const endpoint = field(raw, "navigationEndpoint") ?? field(run, "navigationEndpoint") ?? (isNavigationEndpoint(play) ? play : undefined)
  const videoId = field(raw, "videoId") ?? field(raw, "playlistItemData", "videoId")
  return { ...raw, title, ...(endpoint !== undefined ? { navigationEndpoint: endpoint } : {}), ...(videoId !== undefined ? { videoId } : {}) }
}

/**
 * An album or playlist page header (musicResponsiveHeaderRenderer) has no endpoint of its own. Its ⋮ sits among its
 * buttons, and that menu's Play next and Add to queue queue the page's playlist. YouTube Music gives an album's
 * playlist an OLAK5uy_ id, so the id tells an album page from a playlist page.
 */
function pageHeader(raw: unknown): { raw: unknown; classified: { kind: ItemKind; type: ItemType } } | undefined {
  const buttons = list(field(raw, "buttons"))
  if (!buttons || typeof raw !== "object" || raw === null || field(raw, "navigationEndpoint") !== undefined) return undefined
  const menus = buttons.flatMap(button => field(button, "menuRenderer") ?? [])
  if (menus.length !== 1) return undefined
  const targets = (list(field(menus[0], "items")) ?? []).flatMap(item => {
    const target = field(item, "menuServiceItemRenderer", "serviceEndpoint", "queueAddEndpoint", "queueTarget")
    return target === undefined ? [] : [field(target, "playlistId")]
  })
  const playlistId = targets[0]
  if (typeof playlistId !== "string" || targets.some(id => id !== playlistId)) return undefined
  const album = playlistId.startsWith("OLAK5uy_")
  const pageType: unknown = album ? "MUSIC_PAGE_TYPE_ALBUM" : "MUSIC_PAGE_TYPE_PLAYLIST"
  if (!isPageType(pageType)) return undefined
  return { raw: { ...raw, menu: { menuRenderer: menus[0] } }, classified: { kind: album ? "album" : "playlist", type: { kind: "browse", pageType } } }
}

function episodeCommand(endpoint: unknown, videoId: unknown) {
  const target = field(endpoint, "queueAddEndpoint", "queueTarget")
  const start = field(target, "onEmptyQueue")
  const queued = field(target, "videoId")
  const played = field(start, "watchEndpoint", "videoId")
  if (
    (queued !== undefined && queued !== videoId) ||
    (played !== undefined && played !== videoId) ||
    field(target, "playlistId") !== undefined ||
    field(start, "watchPlaylistEndpoint") !== undefined ||
    field(start, "browseEndpoint") !== undefined ||
    field(start, "watchEndpoint", "playlistId") !== undefined
  )
    return "conflict"
  return queued === videoId && played === videoId && isNavigationEndpoint(start) ? "verified" : "incomplete"
}

const savedIcons = new Set<unknown>(["BOOKMARK", "LIBRARY_SAVED", "LIBRARY_REMOVE"])
const libraryIcons = new Set<unknown>([...savedIcons, "BOOKMARK_BORDER", "LIBRARY_ADD"])
const likeStates = { LIKE: "liked", DISLIKE: "disliked", INDIFFERENT: "not-liked" } as const

/** YouTube Music's like state for a song or playlist, which moves on while a drawn item keeps its old data. */
function storedLike(store: unknown, kind: "videos" | "playlists", id: unknown): keyof typeof likeStates | undefined {
  const status = typeof id === "string" ? field(store, "likeStatus", kind, id) : undefined
  return status === "LIKE" || status === "DISLIKE" || status === "INDIFFERENT" ? status : undefined
}

/**
 * What one toggle of an item's ⋮ does, or null for a toggle we don't offer. Listen again's pin and "Not interested"
 * send feedback tokens too, so only a library icon makes a token Save to library. Songs save through a token,
 * albums and playlists through a like of their playlist.
 */
function itemToggle(toggle: unknown, store: unknown, declaredLike: unknown): Pick<ItemEndpoints, "library" | "like"> | null | undefined {
  // YouTube leaves a false isToggled out. A signed-out page's toggle opens a sign-in prompt and is no library toggle.
  const drawn = field(toggle, "isToggled") ?? false
  if (typeof drawn !== "boolean") return undefined
  const first = field(toggle, "defaultServiceEndpoint"),
    second = field(toggle, "toggledServiceEndpoint")
  if (field(first, "feedbackEndpoint") !== undefined) {
    const icon = field(toggle, "defaultIcon", "iconType")
    if (!libraryIcons.has(icon)) return null
    const token = field(first, "feedbackEndpoint", "feedbackToken")
    const stored = typeof token === "string" ? field(store, "toggleStates", "feedbackToggleStates", token) : undefined
    const selected = typeof stored === "boolean" ? stored : drawn
    const endpoint = selected ? second : first
    return isLibraryEndpoint(endpoint) ? { library: { inLibrary: selected !== savedIcons.has(icon), endpoint } } : undefined
  }
  if (field(first, "likeEndpoint") === undefined) return null
  const target = field(first, "likeEndpoint", "target"),
    song = field(target, "videoId") !== undefined
  const known = song ? (storedLike(store, "videos", field(target, "videoId")) ?? declaredLike) : storedLike(store, "playlists", field(target, "playlistId"))
  const on = known !== undefined ? known === "LIKE" : field(drawn ? second : first, "likeEndpoint", "status") === "INDIFFERENT"
  const endpoint = [first, second].find(entry => field(entry, "likeEndpoint", "status") === (on ? "INDIFFERENT" : "LIKE"))
  if (song) return isLikeEndpoint(endpoint) ? { like: endpoint } : undefined
  return isLibraryEndpoint(endpoint) ? { library: { inLibrary: on, endpoint } } : undefined
}

/** YouTube Music's own record of the library toggle that carries this endpoint, once the endpoint has run. */
export function libraryToggled(raw: unknown, endpoint: unknown): { defaultEndpointFeedbackToken: string; isToggled: boolean } | undefined {
  const token = field(endpoint, "feedbackEndpoint", "feedbackToken")
  if (typeof token !== "string") return undefined
  const menus = [field(raw, "menu"), ...(list(field(raw, "buttons")) ?? [])]
  for (const item of menus.flatMap(menu => list(field(menu, "menuRenderer", "items")) ?? [])) {
    const toggle = field(item, "toggleMenuServiceItemRenderer")
    const first = field(toggle, "defaultServiceEndpoint", "feedbackEndpoint", "feedbackToken")
    if (typeof first !== "string") continue
    if (token === first) return { defaultEndpointFeedbackToken: first, isToggled: true }
    if (token === field(toggle, "toggledServiceEndpoint", "feedbackEndpoint", "feedbackToken")) return { defaultEndpointFeedbackToken: first, isToggled: false }
  }
  return undefined
}

/** With YouTube Music's app state, an item reads as the page stands now, not as it was drawn. */
export function parseItem(item: unknown, inAutomix: boolean, store?: unknown): { info: ItemInfo; incompleteQueue: boolean } | undefined {
  const buttons = list(field(item, "buttons"))
  const isRow = Array.isArray(field(item, "flexColumns"))
  const rowPlay = isRow ? field(item, "overlay", "musicItemThumbnailOverlayRenderer", "content", "musicPlayButtonRenderer", "playNavigationEndpoint") : undefined
  const row = listRow(item, rowPlay)
  const plays = buttons ? buttons.flatMap(button => field(button, "musicPlayButtonRenderer", "playNavigationEndpoint") ?? []) : [rowPlay]
  const episode = plays.some(play => watchType(play) === podcastEpisode)
  const header = episode ? undefined : pageHeader(item)
  let raw = header?.raw ?? row
  if (episode) {
    const menus = buttons ? buttons.filter(button => field(button, "menuRenderer") !== undefined) : [field(item, "menu")]
    if (plays.length !== 1 || menus.length !== 1) return undefined
    raw = episodeItem(item, field(row, "title"), plays[0], menus[0])
  }
  const declaredVideo = field(raw, "videoId")
  const endpointVideo = field(raw, "navigationEndpoint", "watchEndpoint", "videoId")
  if (declaredVideo !== undefined && endpointVideo !== undefined && declaredVideo !== endpointVideo) return undefined
  const classified = header?.classified ?? itemType(raw)
  const title = text(field(raw, "title"))
  if (!classified || title === undefined) return undefined
  const videoId = declaredVideo ?? endpointVideo
  const like = field(raw, "likeStatus")
  if (like !== undefined && like !== "LIKE" && like !== "DISLIKE" && like !== "INDIFFERENT") return undefined
  const known = storedLike(store, "videos", videoId) ?? like
  const endpoints: ItemEndpoints = {}
  const items = list(field(raw, "menu", "menuRenderer", "items"))
  if (classified.kind === "episode" && (buttons || isRow) && (!episode || !items)) return undefined
  let incompleteQueue = false
  for (const item of items ?? []) {
    const renderer = field(item, "menuServiceItemRenderer")
    const endpoint = field(renderer, "serviceEndpoint")
    if (endpoint !== undefined) {
      const insert = isQueueInsertEndpoint(endpoint)
      if (episode && field(endpoint, "queueAddEndpoint") !== undefined) {
        const command = episodeCommand(endpoint, declaredVideo)
        if (command === "conflict") return undefined
        if (command === "incomplete" || !insert) {
          incompleteQueue = true
          continue
        }
      }
      if (insert) {
        if (field(endpoint, "queueAddEndpoint", "queueInsertPosition") === "INSERT_AFTER_CURRENT_VIDEO") endpoints.next = endpoint
        else endpoints.end = endpoint
      } else if (isRemoveFromQueueEndpoint(endpoint)) endpoints.remove = endpoint
      else if (isAddToPlaylistEndpoint(endpoint)) endpoints.save = endpoint
      else if (isLikeEndpoint(endpoint)) endpoints.like = endpoint
      else if (["queueAddEndpoint", "removeFromQueueEndpoint", "addToPlaylistEndpoint", "likeEndpoint"].some(key => field(endpoint, key) !== undefined)) return undefined
    }
    const nav = field(item, "menuNavigationItemRenderer", "navigationEndpoint")
    if (nav !== undefined) {
      if (isNavigationEndpoint(nav)) {
        if (field(nav, "watchEndpoint") !== undefined || field(nav, "watchPlaylistEndpoint") !== undefined) endpoints.mix = nav
        const type = field(nav, "browseEndpoint", "browseEndpointContextSupportedConfigs", "browseEndpointContextMusicConfig", "pageType")
        if (type === "MUSIC_PAGE_TYPE_ALBUM") endpoints.album = nav
        if (type === "MUSIC_PAGE_TYPE_ARTIST") endpoints.artist = nav
      } else if (["watchEndpoint", "watchPlaylistEndpoint", "browseEndpoint"].some(key => field(nav, key) !== undefined)) return undefined
    }
    const toggle = field(item, "toggleMenuServiceItemRenderer")
    if (toggle !== undefined) {
      const slots = itemToggle(toggle, store, like)
      if (slots === undefined) return undefined
      Object.assign(endpoints, slots)
    }
  }
  const rawSelected = field(raw, "selected")
  if (rawSelected !== undefined && typeof rawSelected !== "boolean") return undefined
  const queueItemId = field(raw, "navigationEndpoint", "watchEndpoint", "index")
  const value = {
    ...classified,
    title,
    selected: rawSelected === true,
    autoplay: inAutomix,
    hasOwnLike: like !== undefined,
    likeState: known === undefined ? null : likeStates[known],
    endpoints,
    ...(videoId !== undefined ? { videoId } : {}),
    ...(queueItemId !== undefined ? { queueItemId } : {})
  }
  if (episode && !endpoints.next && !endpoints.end) incompleteQueue = true
  return isItemInfo(value) ? { info: value, incompleteQueue } : undefined
}
