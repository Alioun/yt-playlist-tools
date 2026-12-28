// Runs after ../installed-recovery/site.html on www.youtube.com. It adds YouTube's queue and the command that fills it.
// Requests go to server.mjs.
{
  const { account, lost, items } = window.setup
  const fixture = window.fixture
  // The recovery page repeats this event for everyone who starts to listen. YouTube says it once per page, and a repeat reads as a new page.
  let arrived = false
  window.addEventListener(
    "yt-navigate-finish",
    event => {
      if (arrived) event.stopImmediatePropagation()
      arrived = true
    },
    true
  )
  /** Another page without a reload, as YouTube moves between videos. */
  fixture.navigate = () => {
    arrived = false
    const response = document.querySelector("#movie_player").getPlayerResponse()
    document.dispatchEvent(new CustomEvent("yt-navigate-finish", { detail: { pageType: "WATCH", endpoint: { watchEndpoint: { videoId } }, playerResponse: response } }))
  }
  const panel = document.createElement("ytd-playlist-panel-renderer")
  document.querySelector("ytd-app").append(panel)
  let entries = 0
  const entry = videoId => ({ playlistPanelVideoRenderer: { videoId, playlistSetVideoId: "queued" + ++entries } })
  fixture.queue = () => (panel.data?.contents ?? []).map(row => row.playlistPanelVideoRenderer.videoId)

  // Video cards. A damaged one opens another video than the one it names.
  const cards = document.createElement("section")
  document.querySelector("ytd-app").append(cards)
  for (const { id, video, opens = video } of items) {
    const card = document.createElement("ytd-video-renderer")
    card.id = id
    card.style.cssText = "display:block;width:420px;height:50px"
    card.innerHTML = `<a href="/watch?v=${video}">Fixture card ${id}</a>`
    card.data = { videoId: video, title: { runs: [{ text: "Fixture card " + id }] }, navigationEndpoint: { watchEndpoint: { videoId: opens } } }
    cards.append(card)
  }

  const post = (path, body) => window.send(path, { method: "POST", body: JSON.stringify(body) })
  async function resolve(endpoint, controller) {
    const added = endpoint.signalServiceEndpoint?.actions.find(action => action.addToPlaylistCommand)?.addToPlaylistCommand
    if (added) {
      const videos = await (await post("/fixture/queue", { videos: added.videoIds })).json()
      const contents = [...(panel.data?.contents ?? [entry(videoId)]), ...videos.map(entry)]
      panel.data = { playlistId: "TLPQsynthetic", currentIndex: 0, totalVideos: contents.length, contents }
      document.dispatchEvent(new Event("yt-playlist-data-updated"))
      return controller.onSuccess(endpoint, { status: "STATUS_SUCCEEDED" })
    }
    const { playlistId, actions } = endpoint.playlistEditEndpoint
    const reply = await post("/youtubei/v1/browse/edit_playlist", { playlistId, actions, account })
    return reply.ok ? controller.onSuccess(endpoint, await reply.json()) : controller.onServerError({ code: reply.status })
  }
  // A lost reply answers nothing, as on YouTube.
  const resolveCommand = (endpoint, { commandController }) => void resolve(endpoint, commandController).catch(() => {})
  const instance = lost.includes("commands") ? {} : { resolveCommand }
  window.default_kevlar_base = { fixture: { instance } }
  fixture.take = () => delete instance.resolveCommand
  fixture.give = () => (instance.resolveCommand = resolveCommand)

  window.fetch = (url, options) => post(new URL(url, location.href).pathname, { ...JSON.parse(options.body), account })
}
