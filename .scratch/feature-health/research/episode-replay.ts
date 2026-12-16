// Offline replay of two signed-out Music responses. Both renderers described the same episode.
import assert from "node:assert/strict"

const episode = "episode0001"
const other = "episode0002"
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

if (import.meta.main) {
  await import("../../../tools/fixtures/items-music/preload")
  const { musicFixture } = await import("../../../tools/fixtures/items-music/harness")
  const { rawPageHeader } = await import("../../../src/page/gateway.specimens")
  const { defineRaw } = await import("../../../src/page/live-read.specimens")
  const h = await musicFixture()
  const row = "ytmusic-responsive-list-item-renderer"
  const header = "ytmusic-responsive-header-renderer"
  async function read(label: string, tag: string, data: unknown) {
    const target = document.createElement(tag)
    defineRaw(target, "data", data)
    h.app.append(target)
    const before = h.signals.length
    const result = await h.link.run({ job: { kind: "itemInfo" } }, { target })
    target.remove()
    const signal = h.signals[before]
    if (!result.ok) {
      assert.equal(result.reason, "unavailable")
      assert.equal(signal?.site, "music")
      assert.equal(signal?.kind, "unrecognised")
      assert.equal(signal.job, "itemInfo")
      assert.equal(signal.route, "page-read.item-info")
      assert.equal(signal.watchId, "read.target.data")
      assert.equal(signal.pageType, "other")
    }
    console.log(label, result.ok ? result.data.kind : signal?.kind)
    return result.ok ? result.data : undefined
  }
  try {
    // Both fail on the reader in build 1.5.0.277.
    assert.equal(await read("Episode row", row, searchRow()), undefined)
    assert.equal(await read("Episode header", header, pageHeader()), undefined)
    // Synthetic conflicts. The row contradicts its play button. The header's commands disagree.
    assert.equal(await read("Conflicting row", row, searchRow({ declared: other })), undefined)
    assert.equal(await read("Conflicting header", header, pageHeader(other)), undefined)
    const control = await read("Row without title link", row, searchRow({ linked: false }))
    assert.equal(control?.kind, "episode")
    assert.equal(control.videoId, episode)
    assert.ok(control.endpoints.next && control.endpoints.end)
    assert.equal((await read("Album header", header, rawPageHeader()))?.kind, "album")
    assert.deepEqual(h.errors, [])
  } finally {
    h.dispose()
  }
}
