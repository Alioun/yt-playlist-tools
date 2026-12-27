import type { Site } from "./outcome"

/** What the static watch reads: the page itself, what that page tells the player about its video, YouTube's app code, its player code and its styles. */
export type Source = "page" | "video" | "app" | "player" | "styles"
export type Needle = {
  readonly id: string
  readonly site: Site
  readonly source: Source
  /** The string as the product's source holds it. `tests/watch/static.test.ts` fails once the product stops using it. */
  readonly name: string
  readonly pattern: RegExp
  readonly breaks: readonly string[]
}

/** The features' names as the settings page shows them. */
export const feature = {
  autoAdd: "Auto-add",
  keys: "Playlist shortcuts",
  quickSave: "Quick-save on thumbnails",
  queue: "Queue button on thumbnails",
  save: "Watch-page button",
  shorts: "Watch-page button on Shorts",
  cardMenu: "Right-click for the video menu",
  browserMenu: "Save from the browser's menu",
  gather: "Gather tabs",
  music: "Quick actions on YouTube Music",
  musicKeys: "Quick-action shortcuts",
  sync: "Settings sync"
} as const
const saving = [feature.autoAdd, feature.keys, feature.quickSave, feature.save, feature.browserMenu, feature.gather]
const cards = [feature.quickSave, feature.queue, feature.keys, feature.cardMenu]
export const playback = [feature.autoAdd, feature.keys, feature.save]
const musicQueue = [feature.music, feature.musicKeys]
const everything = [...new Set([...saving, ...cards, feature.shorts, feature.music, feature.musicKeys])]

// YouTube renames variables with every release, so a needle is a name YouTube can't rename: a string, an event, an element or a
// property other code reads by name. It must stand alone, so `next` never matches inside another name.
function standing(name: string): RegExp {
  return new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`)
}
function group(site: Site, source: Source, breaks: readonly string[], names: readonly (string | readonly [name: string, pattern: RegExp])[]): Needle[] {
  return names.map(entry => {
    const [name, pattern] = typeof entry === "string" ? [entry, standing(entry)] : entry
    return { id: `${site === "YouTube" ? "www" : "music"}.${source}.${name}`, site, source, name, pattern, breaks }
  })
}
const key = (name: string) => [name, new RegExp(`"${name}":`)] as const

export const needles: readonly Needle[] = [
  ...(["YouTube", "YouTube Music"] as const).flatMap(site =>
    group(site, "page", site === "YouTube" ? everything.filter(name => name !== feature.music && name !== feature.musicKeys) : musicQueue, [
      key("LOGGED_IN"),
      key("DATASYNC_ID"),
      key("INNERTUBE_CONTEXT"),
      key("INNERTUBE_CONTEXT_CLIENT_NAME"),
      key("INNERTUBE_CONTEXT_CLIENT_VERSION"),
      key("visitorData")
    ])
  ),
  ...group("YouTube", "video", playback, [key("videoDetails"), key("channelId"), key("lengthSeconds")]),

  // Requests, and how they name the account.
  ...group("YouTube", "app", saving, [
    "playlist/get_add_to_playlist",
    "browse/edit_playlist",
    "ACTION_ADD_VIDEO",
    "ACTION_REMOVE_VIDEO",
    "ACTION_REMOVE_VIDEO_BY_VIDEO_ID",
    "FEplaylist_aggregation",
    "excludeWatchLater",
    "playlistAddToOptionRenderer",
    "toggleableListItemViewModel",
    "saveToPlaylistListEntity",
    "containsSelectedVideos",
    "SAPISIDHASH",
    "SAPISID1PHASH",
    "SAPISID3PHASH",
    "USER_SESSION_ID",
    "SESSION_INDEX",
    "DELEGATED_SESSION_ID",
    "X-Goog-AuthUser",
    "X-Goog-PageId",
    "onBehalfOfUser"
  ]),
  ...group("YouTube", "app", [feature.keys, feature.save, feature.gather], ["playlist/create"]),
  ...group("YouTube", "app", [feature.sync, feature.browserMenu, feature.gather], ["account/account_menu", "ytd-active-account-header-renderer"]),
  ...group("YouTube", "app", [feature.autoAdd], ["navigation/resolve_url", "reel/reel_item_watch"]),

  // YouTube's own command resolver and its queue.
  ...group("YouTube", "app", [feature.queue, ...saving], [["default_", /(?<![\w-])default_\w+/], "resolveCommand", "commandController", "onSuccess", "onServerError"]),
  ...group(
    "YouTube",
    "app",
    [feature.queue, feature.gather],
    [
      "addToPlaylistCommand",
      "PLAYLIST_EDIT_LIST_TYPE_QUEUE",
      ["TLPQ", /(?<![\w-])TLPQ/],
      "openMiniplayer",
      "onCreateListCommand",
      "refreshPlaylistCommand",
      "ACTION_MOVE_VIDEO_AFTER",
      "movedSetVideoIdPredecessor",
      "playlistSetVideoId",
      "yt-playlist-manager",
      "getPlaylistData",
      "yt-playlist-data-updated",
      "yt-action",
      "ytd-playlist-panel-renderer"
    ]
  ),

  // The page: navigation, thumbnails, the watch page's buttons and Shorts.
  ...group("YouTube", "app", playback, ["yt-navigate-finish", "yt-player-updated", "movie_player", "shorts-player"]),
  ...group("YouTube", "app", cards, [
    "yt-lockup-view-model",
    "ytLockupViewModelContentImage",
    "rawProps",
    "ytd-video-renderer",
    "ytd-rich-grid-media",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-panel-video-renderer",
    "ytd-playlist-video-renderer",
    "ytm-shorts-lockup-view-model",
    "shortsLockupViewModelHostEndpoint",
    "lockupViewModel",
    "horizontalShelfViewModel",
    "itemSectionRenderer",
    "loggingDirectives",
    "ytd-video-preview"
  ]),
  ...group("YouTube", "app", [feature.cardMenu], ["ytLockupMetadataViewModelMenuButton", "tp-yt-iron-dropdown", "positionTarget"]),
  ...group("YouTube", "app", [feature.save], ["ytd-watch-metadata", "ytd-menu-renderer", "top-level-buttons-computed"]),
  ...group("YouTube", "app", [feature.shorts], ["ytd-reel-video-renderer", "ytd-reel-video-renderer-cow", "reel-action-bar-view-model", "pivot-button-view-model"]),
  ...group("YouTube", "player", playback, ["getVideoData", "getPlayerResponse", "getPresentingPlayerType", "getCurrentTime", "getDuration", "onVideoDataChange", "ad-showing"]),
  ...group("YouTube", "player", [feature.autoAdd], ["onAdStart", "onAdEnd", "isPostLiveDvr", "isLiveContent", "PLAYBACK_MODE_PAUSED_ONLY"]),
  ...group("YouTube", "player", [feature.queue], ["getPlayerState", "ytp-modern-videowall-still"]),
  // Every control and notice on YouTube copies the dark theme from this mark. YouTube Music is always dark, so nothing there needs its styles.
  ...group("YouTube", "styles", ["Dark colours for every button and notice on YouTube"], [['hasAttribute("dark")', /html\[dark\]/]]),

  // YouTube Music's queue, its state and its page.
  ...group("YouTube Music", "app", musicQueue, [
    "networkManager",
    ["/music/get_queue", /music\/get_queue/],
    "getItems",
    "getCurrentItemIndex",
    "removeItem",
    "ADD_ITEMS",
    "SET_QUEUE_CONTEXT_PARAMS",
    "queueAddEndpoint",
    "removeFromQueueEndpoint",
    "queueInsertPosition",
    "INSERT_AFTER_CURRENT_VIDEO",
    "INSERT_AT_END",
    "ytmusic-player-queue",
    "ytmusic-player-queue-item",
    "ytmusic-reorderable-list-drop",
    "automix-contents",
    "ytmusicServiceMenuItemBehavior",
    "ytmusic-menu-service-item-renderer",
    "yt-add-to-toast-action"
  ]),
  ...group("YouTube Music", "app", musicQueue, [
    "handleServiceEndpoint",
    "handleNavigationEndpoint",
    "likeEndpoint",
    "addToPlaylistEndpoint",
    "feedbackToggleStates",
    "SET_FEEDBACK_TOGGLE_STATE",
    "castConnectionState",
    "musicVideoType"
  ]),
  ...group("YouTube Music", "app", musicQueue, [
    "ytmusic-app",
    "ytmusic-responsive-list-item-renderer",
    "ytmusic-two-row-item-renderer",
    "ytmusic-item-thumbnail-overlay-renderer",
    "ytmusic-responsive-header-renderer",
    "action-buttons",
    "ytmusic-player-bar",
    "like-button-renderer",
    "yt-video-action-bar-view-model"
  ]),
  ...group("YouTube Music", "player", [feature.musicKeys, feature.music], ["getVideoData", "getCurrentTime", "getDuration", "getPlayerResponse"])
]

/** YouTube's experiments that would move something Perchling uses. Reported, never failed. */
export const flags = ["music_web_enable_wiz_miniplayer", "pageid_as_header_web"] as const
