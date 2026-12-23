// Offline replay of two signed-out Music responses. Both renderers described the same episode.
export const episode = "episode0001"
export const other = "episode0002"
const title = "Example episode"
const play = (videoId: string) => ({
  watchEndpoint: {
    videoId,
    watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: "MUSIC_VIDEO_TYPE_PODCAST_EPISODE" } }
  }
})
const playButton = () => ({ musicPlayButtonRenderer: { playNavigationEndpoint: play(episode) } })
const command = (queueInsertPosition: string, videoId: string) => ({
  menuServiceItemRenderer: {
    serviceEndpoint: { queueAddEndpoint: { queueInsertPosition, queueTarget: { videoId, onEmptyQueue: play(videoId) } } }
  }
})
const menu = (end: string) => ({
  menuRenderer: { items: [command("INSERT_AFTER_CURRENT_VIDEO", episode), command("INSERT_AT_END", end)] }
})
const titleLink = {
  browseEndpoint: {
    browseId: `MPED${episode}`,
    browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_NON_MUSIC_AUDIO_TRACK_PAGE" } }
  }
}

export function searchRow({ linked = true, declared = episode } = {}) {
  const run = linked ? { text: title, navigationEndpoint: titleLink } : { text: title }
  return {
    flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run] } } }],
    playlistItemData: { videoId: declared },
    overlay: { musicItemThumbnailOverlayRenderer: { content: playButton() } },
    menu: menu(episode)
  }
}
export function pageHeader(end = episode) {
  return { title: { runs: [{ text: title }] }, buttons: [playButton(), menu(end)] }
}
