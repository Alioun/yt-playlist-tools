import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const load = name => readFile(new URL(name, import.meta.url), "utf8")
const base = await load("../installed-recovery/site.html")
const scripts = { "www.youtube.com": await load("www.js"), "music.youtube.com": await load("music.js") }
const notices = await load("notices.js")
const watchPage = (video, list) => `https://www.youtube.com/watch?v=${video}&list=${list}`

function swap(text, from, to) {
  assert.ok(text.includes(from), "the recovery page still holds " + from)
  return text.replaceAll(from, () => to)
}

/**
 * Both synthetic sites and the one service behind them. Every open tab talks to it, so it holds what YouTube would hold:
 * the playlists, each write that arrived and each queue addition. A check reads those counts here, not in a page.
 */
export function createServer() {
  const server = {
    account: "synthetic-account",
    signedIn: true,
    /** Whether a page of a signed-in user says which account it belongs to. */
    named: true,
    /** The account YouTube answers as when the user has switched since the page loaded. Otherwise a page is answered as its own account. */
    switched: null,
    /** What a page lacks from its first moment, such as "rows" or "bar". Without "config" Perchling has nothing to start on. */
    lost: [],
    /** The extra items a page shows: episodes and album headers on YouTube Music, video cards on YouTube. */
    items: [],
    /** Whether a playlist listing says which lists hold the video. Without the marks YouTube Music lists only names, and YouTube answers nothing useful. */
    marks: true,
    /** Turns YouTube's temporary player list on or off. */
    player: true,
    /** Answers a request in its own way: `{ status }`, `{ body }`, "lost" for a write that arrives and whose reply doesn't, or "vanished" for one that never arrives. It may take its time. */
    fault: () => undefined,
    /** Which of the videos sent to a queue YouTube really adds. */
    accepts: videos => videos,
    playlists: new Map([
      ["PL_synthetic", { title: "Fixture list", entries: [] }],
      ["PL_spare", { title: "Fixture spare", entries: [] }]
    ]),
    /** Each playlist write that reached YouTube, whether or not it was allowed. */
    writes: [],
    /** Each addition to a YouTube queue. */
    queued: [],
    /** Each request for YouTube's temporary player list, and whether YouTube made it. */
    lists: [],
    requests: [],
    handle
  }
  let entries = 0

  function edit(body) {
    const { playlistId, actions } = body
    const list = server.playlists.get(playlistId)
    const results = actions.map(({ action, addedVideoId, setVideoId }) => {
      if (action === "ACTION_ADD_VIDEO") {
        const entry = { videoId: addedVideoId, setVideoId: "entry" + ++entries }
        list.entries.push(entry)
        return { playlistEditVideoAddedResultData: entry }
      }
      list.entries = list.entries.filter(entry => entry.setVideoId !== setVideoId)
      return undefined
    })
    return { status: "STATUS_SUCCEEDED", ...(results.every(Boolean) ? { playlistEditResults: results } : {}) }
  }

  function answer(path, body, hostname) {
    const lists = [...server.playlists].map(([playlistId, { title, entries }]) => ({ playlistId, title: { simpleText: title }, entries }))
    if (path.endsWith("/account_menu")) return { accountHeaderRenderer: { accountName: "Fixture account" } }
    if (path.endsWith("/get_add_to_playlist")) {
      if (!server.marks) return hostname === "music.youtube.com" ? { contents: lists.map(({ playlistId, title }) => ({ playlistAddToOptionRenderer: { playlistId, title } })) } : {}
      const holds = entries => body.videoIds.every(video => entries.some(entry => entry.videoId === video))
      return { contents: lists.map(({ entries, ...list }) => ({ playlistAddToOptionRenderer: { ...list, containsSelectedVideos: holds(entries) ? "ALL" : "NONE" } })) }
    }
    if (path.endsWith("/browse")) return { contents: lists.map(({ playlistId, title }) => ({ playlistRenderer: { playlistId, title } })) }
    if (path.endsWith("/next")) return { videoOwnerRenderer: { navigationEndpoint: { browseEndpoint: { browseId: "UCsyntheticsyntheticsynt" } } } }
    if (path.endsWith("/get_queue")) return { queueDatas: body.videoIds.map(videoId => ({ content: { playlistPanelVideoRenderer: { videoId } } })) }
    if (path.endsWith("/edit_playlist")) return edit(body)
    return {}
  }

  function page(url) {
    const address = new URL(url)
    // Without its player list, YouTube leaves the tab on an ordinary page that has no list in its address.
    const videos = address.pathname === "/watch_videos" && address.searchParams.get("video_ids").split(",")
    if (videos) server.lists.push({ videos, made: server.player })
    if (videos && server.player) {
      const [first] = videos
      return `<!doctype html><script>location.replace(${JSON.stringify(watchPage(first, "TLGGsynthetic"))})</script>`
    }
    const state = JSON.stringify({ account: server.account, signedIn: server.signedIn, lost: server.lost, items: server.items })
    let html = swap(base, "synthetic-account", server.account)
    html = swap(html, '!new URLSearchParams(location.search).has("signedout")', String(server.signedIn))
    if (!server.named) html = swap(html, "DATASYNC_ID: signedIn ?", "DATASYNC_ID: false ?")
    // The recovery page answers its own requests. Here each one travels to this server.
    html = swap(html, "<main></main>", "<main></main><script>window.send = window.fetch.bind(window)</script>")
    if (server.lost.includes("config")) html = swap(html, "window.ytcfg =", "window.renamedConfig =")
    html += `<script>window.setup = ${state}</script><script>${scripts[address.hostname]}</script><script>${notices}</script>`
    return html
  }

  async function handle({ url, method, body: text, from }) {
    if (method === "GET") return { contentType: "text/html", body: page(url) }
    const { hostname, pathname } = new URL(url)
    const body = JSON.parse(text)
    if (pathname === "/fixture/queue") {
      const added = server.accepts(body.videos)
      server.queued.push({ sent: body.videos, added })
      return { contentType: "application/json", body: JSON.stringify(added) }
    }
    server.requests.push({ path: pathname, body, from })
    const fault = await server.fault(pathname, body, from)
    if (fault === "vanished") return "lost"
    const write = pathname.endsWith("/edit_playlist")
    if (write)
      server.writes.push({
        playlist: body.playlistId,
        actions: body.actions.map(({ action, addedVideoId, setVideoId }) => [action === "ACTION_ADD_VIDEO" ? "add" : "remove", addedVideoId ?? setVideoId])
      })
    const responseContext = { mainAppWebResponseContext: { datasyncId: server.switched ?? body.account ?? server.account } }
    // A broken answer still says whose it is, so only its contents are lost.
    if (fault && fault !== "lost") return { status: fault.status ?? 200, contentType: "application/json", body: JSON.stringify({ responseContext, ...fault.body }) }
    const result = JSON.stringify({ responseContext, ...answer(pathname, body, hostname) })
    return fault === "lost" ? "lost" : { contentType: "application/json", body: result }
  }

  return server
}
