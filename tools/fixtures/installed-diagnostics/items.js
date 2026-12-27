// Runs after ../installed-recovery/site.html. It adds two items Perchling can't read, one it can, and switches for answers that fail.
{
  const music = location.hostname === "music.youtube.com"
  const app = document.querySelector("main > *")
  // Each document has its own item, because Perchling remembers what it saved.
  const item = "synthetB" + videoId.slice(-2) + "1"
  const other = "synthetB" + videoId.slice(-2) + "2"
  const fixture = window.fixture
  Object.assign(fixture, { saved: [], queued: [], contained: [], unmarked: false, loseReply: false, breakReads: false })

  const column = document.createElement("section")
  app.append(column)
  function place(id, tag, html, data) {
    const element = document.createElement(tag)
    element.id = id
    element.style.cssText = "display:block;width:420px;height:70px"
    element.innerHTML = html
    element.data = data
    column.append(element)
  }

  if (music) {
    const play = videoId => ({
      watchEndpoint: { videoId, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: "MUSIC_VIDEO_TYPE_PODCAST_EPISODE" } } }
    })
    const service = serviceEndpoint => ({ menuServiceItemRenderer: { serviceEndpoint } })
    const queueAdd = queueInsertPosition => service({ queueAddEndpoint: { queueInsertPosition, queueTarget: { videoId: item, onEmptyQueue: play(item) } } })
    // The declared video has to match the play button, the title link and both queue commands.
    const episode = declared => ({
      flexColumns: [
        {
          musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "Fixture episode", navigationEndpoint: { browseEndpoint: { browseId: "MPED" + item } } }] } }
        }
      ],
      playlistItemData: { videoId: declared },
      overlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: play(item) } } } },
      menu: { menuRenderer: { items: [queueAdd("INSERT_AFTER_CURRENT_VIDEO"), queueAdd("INSERT_AT_END"), service({ addToPlaylistEndpoint: { videoId: item } })] } }
    })
    const link = `<a href="/browse/MPED${item}">Fixture episode</a><ytmusic-menu-renderer></ytmusic-menu-renderer>`
    place("damaged", "ytmusic-responsive-list-item-renderer", link, episode(other))
    place("conflicting", "ytmusic-responsive-list-item-renderer", link + `<a href="/browse/MPED${other}">Fixture other</a>`, episode(item))
    place("readable", "ytmusic-responsive-list-item-renderer", link, episode(item))
    const queue = app.queue.getItems()
    customElements.define(
      "ytmusic-menu-service-item-renderer",
      class extends HTMLElement {
        ytmusicServiceMenuItemBehavior = {
          handleCommand({ queueAddEndpoint: { queueInsertPosition, queueTarget } }) {
            const next = queueInsertPosition === "INSERT_AFTER_CURRENT_VIDEO"
            const entry = {
              playlistPanelVideoRenderer: { title: { runs: [{ text: "Fixture episode" }] }, navigationEndpoint: { watchEndpoint: { videoId: queueTarget.videoId, index: queue.length } } }
            }
            queue.splice(next ? 1 : queue.length, 0, entry)
            fixture.queued.push([queueTarget.videoId, next ? "next" : "end"])
          }
        }
      }
    )
  } else {
    const card = videoId => ({ videoId, title: { runs: [{ text: "Fixture card" }] }, navigationEndpoint: { watchEndpoint: { videoId } } })
    const link = `<a href="/watch?v=${item}">Fixture card</a>`
    place("damaged", "ytd-video-renderer", link, { ...card(item), navigationEndpoint: { watchEndpoint: { videoId: other } } })
    place("conflicting", "ytd-video-renderer", link + `<a href="/watch?v=${other}">Fixture other</a>`, card(item))
    place("readable", "ytd-video-renderer", link, card(item))
  }

  const responseContext = { mainAppWebResponseContext: { datasyncId: "synthetic-account" } }
  // Answers what these checks change. Anything else falls through to the recovery page.
  // A function declaration here would replace the recovery page's own answer.
  const answer = (path, body) => {
    if (fixture.breakReads && !path.endsWith("/account_menu")) return { responseContext }
    if (path.endsWith("/get_add_to_playlist")) {
      const marked = playlistId => (fixture.unmarked ? undefined : fixture.contained.includes(playlistId) ? "ALL" : "NONE")
      const option = (playlistId, title) => ({ playlistAddToOptionRenderer: { playlistId, title: { simpleText: title }, containsSelectedVideos: marked(playlistId) } })
      return { responseContext, contents: [option("PL_synthetic", "Fixture list"), option("PL_spare", "Fixture spare")] }
    }
    // YouTube refreshes the list from its Playlists page.
    if (path.endsWith("/browse")) {
      const list = (playlistId, title) => ({ playlistRenderer: { playlistId, title: { simpleText: title } } })
      return { responseContext, contents: [list("PL_synthetic", "Fixture list"), list("PL_spare", "Fixture spare")] }
    }
    const added = path.endsWith("/browse/edit_playlist") && body.actions?.[0]?.addedVideoId
    if (!added) return undefined
    fixture.saved.push([body.playlistId, added])
    fixture.contained.push(body.playlistId)
    if (fixture.loseReply) throw new TypeError("Reply lost")
    return { responseContext, status: "STATUS_SUCCEEDED", playlistEditResults: [{ playlistEditVideoAddedResultData: { videoId: added, setVideoId: "SYNTHETIC" } }] }
  }
  if (music) {
    const original = app.networkManager.fetch
    app.networkManager.fetch = async (path, body) => answer(path, body) ?? original(path, body)
    const player = document.querySelector("#movie_player")
    const videoData = player.getVideoData
    // A player that names another video than the queue's selected entry can't be read as what is playing.
    player.getVideoData = () => (fixture.breakReads ? { video_id: other } : videoData())
  } else {
    const original = window.fetch
    window.fetch = async (url, options) => {
      const found = answer(new URL(url, location.href).pathname, JSON.parse(options.body))
      return found ? Response.json(found) : original(url, options)
    }
  }
}
