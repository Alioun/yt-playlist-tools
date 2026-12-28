// Runs after ../installed-recovery/site.html on music.youtube.com. It adds songs, a queue that YouTube Music's own commands change,
// and a switch for each command the page can lose. Requests go to server.mjs.
{
  const { account, lost, items } = window.setup
  const app = document.querySelector("ytmusic-app")
  const fixture = window.fixture
  const names = { [videoId]: "Playing song", syntheticQ1: "Waiting one", syntheticQ2: "Waiting two", syntheticQ3: "Waiting three" }
  Object.assign(fixture, { queue: [], liked: [] })

  // Songs
  const play = (videoId, index) => ({
    watchEndpoint: { videoId, ...(index === undefined ? {} : { index }), watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: "MUSIC_VIDEO_TYPE_ATV" } } }
  })
  const service = serviceEndpoint => ({ menuServiceItemRenderer: { serviceEndpoint } })
  const like = (videoId, status) => ({ likeEndpoint: { status, target: { videoId } } })
  const menu = videoId => ({
    menuRenderer: {
      items: [
        ...["INSERT_AFTER_CURRENT_VIDEO", "INSERT_AT_END"].map(queueInsertPosition => service({ queueAddEndpoint: { queueInsertPosition, queueTarget: { videoId, onEmptyQueue: play(videoId) } } })),
        service({ addToPlaylistEndpoint: { videoId } }),
        { toggleMenuServiceItemRenderer: { defaultServiceEndpoint: like(videoId, "LIKE"), toggledServiceEndpoint: like(videoId, "INDIFFERENT") } }
      ]
    }
  })
  const runs = text => ({ runs: [{ text }] })
  const queued = (videoId, index, selected = false) => ({
    playlistPanelVideoRenderer: { videoId, selected, title: runs(names[videoId] ?? videoId), longBylineText: runs("Test artist"), navigationEndpoint: play(videoId, index), menu: menu(videoId) }
  })
  const box = "display:block;width:420px;height:50px"

  // A page whose rows were renamed still shows its songs, but in elements Perchling has never seen.
  const rowTag = lost.includes("rows") ? "ytmusic-renamed-item-renderer" : "ytmusic-responsive-list-item-renderer"
  const list = document.createElement("section")
  for (let i = 1; i <= 7; i++) {
    const id = "syntheticR" + i
    names[id] = "Fixture song " + i
    const row = document.createElement(rowTag)
    row.id = "row" + i
    row.style.cssText = box
    row.innerHTML = `<a href="/watch?v=${id}">${names[id]}</a><ytmusic-menu-renderer></ytmusic-menu-renderer>`
    row.data = {
      flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: names[id], navigationEndpoint: play(id) }] } } }],
      playlistItemData: { videoId: id },
      overlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: play(id) } } } },
      menu: menu(id)
    }
    list.append(row)
  }
  app.append(list)

  // Podcast episodes and album headers, as a case describes them. `links` are what the page shows, and the rest is the data behind it.
  // `declared` is the video a row says it is, when that differs from the one it plays.
  const episodePlay = videoId => ({ watchEndpoint: { videoId, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: "MUSIC_VIDEO_TYPE_PODCAST_EPISODE" } } } })
  const command = ({ position, target, start }) => service({ queueAddEndpoint: { queueInsertPosition: position, queueTarget: { videoId: target, onEmptyQueue: episodePlay(start) } } })
  const albumCommand = playlistId => queueInsertPosition => service({ queueAddEndpoint: { queueInsertPosition, queueTarget: { playlistId, onEmptyQueue: { watchEndpoint: { playlistId } } } } })
  const positions = ["INSERT_AFTER_CURRENT_VIDEO", "INSERT_AT_END"]
  function describe(element, { name, video, declared = video, album, titled, links = [], commands = positions.map(position => ({ position, target: video, start: video })) }) {
    const anchors = links.map(href => `<a href="${href}">${name}</a>`).join(" ") || `<span>${name}</span>`
    const title = { runs: [{ text: name, ...(titled ? { navigationEndpoint: { browseEndpoint: { browseId: "MPED" + titled } } } : {}) }] }
    const playButton = { musicPlayButtonRenderer: { playNavigationEndpoint: album ? { watchPlaylistEndpoint: { playlistId: album } } : episodePlay(video) } }
    const menu = { menuRenderer: { items: album ? positions.map(albumCommand(album)) : commands.map(command) } }
    names[album ?? video] = name
    if (element.localName === "ytmusic-responsive-header-renderer") {
      element.innerHTML = `${anchors}<div id="action-buttons"><ytmusic-menu-renderer></ytmusic-menu-renderer></div>`
      element.data = { title, buttons: [playButton, menu] }
    } else {
      element.innerHTML = `${anchors}<ytmusic-menu-renderer></ytmusic-menu-renderer>`
      element.data = {
        flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: title } }],
        playlistItemData: { videoId: declared },
        overlay: { musicItemThumbnailOverlayRenderer: { content: playButton } },
        menu
      }
    }
  }
  for (const item of items) {
    const element = document.createElement(item.header ? "ytmusic-responsive-header-renderer" : "ytmusic-responsive-list-item-renderer")
    element.id = item.id
    element.style.cssText = box
    describe(element, item)
    list.append(element)
  }
  fixture.describe = (id, item) => describe(document.getElementById(id), item)
  /** The next read of this item finds it as it was. By the time that read ends, the page shows another one. */
  fixture.changeDuringRead = (id, item) => {
    const element = document.getElementById(id)
    const { data } = element
    Object.defineProperty(element, "data", {
      configurable: true,
      get() {
        delete element.data
        element.data = data
        queueMicrotask(() => describe(element, item))
        return data
      }
    })
  }
  const bar = document.querySelector("ytmusic-player-bar")
  if (lost.includes("bar") || lost.includes("hidden-bar")) bar.querySelector("#like-button-renderer").remove()
  if (lost.includes("hidden-bar")) bar.style.display = "none"

  // The queue
  customElements.define("ytmusic-player-queue", class extends HTMLElement {})
  const panel = document.createElement("ytmusic-player-queue")
  panel.id = "queue"
  app.append(panel)
  let next = 10
  let state = { castStatus: { castConnectionData: { castConnectionState: "DISCONNECTED" } }, likeStatus: { videos: {}, playlists: {} }, queue: {} }
  const listeners = new Set()
  function draw() {
    const { items } = state.queue
    panel.data = items
    panel.replaceChildren(
      ...items.map(({ playlistPanelVideoRenderer: song }) => {
        const element = document.createElement("ytmusic-player-queue-item")
        element.id = "queued-" + song.videoId
        element.style.cssText = box
        element.innerHTML = `<span>${song.title.runs[0].text}</span><ytmusic-menu-renderer></ytmusic-menu-renderer>`
        element.toggleAttribute("selected", song.selected)
        element.data = song
        return element
      })
    )
    fixture.queue = items.map(item => item.playlistPanelVideoRenderer.videoId)
  }
  function change(patch) {
    state = { ...state, ...patch }
    if (patch.queue) draw()
    for (const listener of listeners) listener()
  }
  const setQueue = items => change({ queue: { items, nextQueueItemId: next } })
  function insert(videoId, end) {
    const { items } = state.queue
    setQueue(items.toSpliced(end ? items.length : 1, 0, queued(videoId, next++)))
  }
  fixture.reset = () => setQueue([queued(videoId, 0, true), queued("syntheticQ1", 1), queued("syntheticQ2", 2), queued("syntheticQ3", 3)])
  const store = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  const queue = { store, getItems: () => state.queue.items, getCurrentItemIndex: () => 0 }
  app.queue = queue
  panel.queue = queue

  customElements.define(
    "ytmusic-menu-service-item-renderer",
    class extends HTMLElement {
      ytmusicServiceMenuItemBehavior = {
        handleCommand: ({ queueAddEndpoint: { queueInsertPosition, queueTarget } }) => insert(queueTarget.videoId ?? "syntheticA1", queueInsertPosition === "INSERT_AT_END")
      }
    }
  )
  panel.addEventListener("ytmusic-reorderable-list-drop", event => panel.onDrop?.(event))

  // Each command YouTube Music can stop answering, and how it goes away. Giving it back undoes exactly that.
  const defined = customElements.get.bind(customElements)
  const commands = {
    insert: {
      take() {
        customElements.get = name => (name === "ytmusic-menu-service-item-renderer" ? undefined : defined(name))
        delete store.dispatch
      },
      give() {
        customElements.get = defined
        store.dispatch = ({ type, payload }) => {
          if (type === "ADD_ITEMS") for (const item of payload.items) insert(item.playlistPanelVideoRenderer.videoId, payload.index >= state.queue.items.length)
        }
      }
    },
    move: {
      take: () => delete panel.onDrop,
      give() {
        panel.onDrop = ({ detail: { dragEl } }) => {
          const to = [...dragEl.parentElement.children].indexOf(dragEl)
          const rest = state.queue.items.filter(item => item.playlistPanelVideoRenderer.videoId !== dragEl.data.videoId)
          setQueue(rest.toSpliced(to, 0, { playlistPanelVideoRenderer: dragEl.data }))
        }
      }
    },
    like: {
      take: () => delete app.handleServiceEndpoint,
      give() {
        app.handleServiceEndpoint = ({ likeEndpoint: { status, target } }) => {
          fixture.liked.push([target.videoId, status])
          change({ likeStatus: { ...state.likeStatus, videos: { ...state.likeStatus.videos, [target.videoId]: status } } })
        }
      }
    },
    // A player that names another song than the queue's selected entry can't be read as what is playing.
    playing: {
      take: () => (document.querySelector("#movie_player").getVideoData = () => ({ video_id: "syntheticXX" })),
      give: () => (document.querySelector("#movie_player").getVideoData = () => ({ video_id: videoId }))
    }
  }
  fixture.take = name => void commands[name].take()
  fixture.give = name => void commands[name].give()
  for (const [name, command] of Object.entries(commands)) command[lost.includes(name) ? "take" : "give"]()
  fixture.reset()

  app.networkManager.fetch = async (path, body) => {
    const reply = await window.send("/youtubei/v1" + path, { method: "POST", body: JSON.stringify({ ...body, account }) })
    if (!reply.ok) throw Object.assign(new Error("Refused"), { status: reply.status })
    return reply.json()
  }
}
