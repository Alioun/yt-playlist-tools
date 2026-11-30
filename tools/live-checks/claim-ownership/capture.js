// Paste into the DevTools console of a signed-in https://www.youtube.com tab (ACC-30, ACC-35).
// It asks for three playlist titles, sends the reads Perchling's claim could use, and downloads
// perchling-ownership-capture.json. Requests go only to youtube.com. Cookie values stay in this tab:
// they sign the requests as Perchling's page gateway does and never enter the file.
void (async () => {
  const cfg = key => window.ytcfg?.get?.(key)
  if (location.origin !== "https://www.youtube.com" || cfg("LOGGED_IN") !== true) {
    alert("Open www.youtube.com, signed in to the account to check, and run this again.")
    return
  }
  const roles = {
    owned: prompt("Title of a playlist this account made:"),
    collaborative: prompt("Title of a playlist this account collaborates on but didn't make (leave empty if none):"),
    saved: prompt("Title of a playlist saved from another channel (leave empty if none):")
  }
  const cookie = name =>
    document.cookie
      .split("; ")
      .find(entry => entry.startsWith(`${name}=`))
      ?.slice(name.length + 1)
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("")
  async function authorization() {
    const time = Math.floor(Date.now() / 1000),
      session = cfg("USER_SESSION_ID"),
      third = cookie("__Secure-3PAPISID")
    const parts = []
    for (const [scheme, value] of [
      ["SAPISIDHASH", cookie("SAPISID") || third],
      ["SAPISID1PHASH", cookie("__Secure-1PAPISID")],
      ["SAPISID3PHASH", third]
    ]) {
      if (!value) continue
      const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${session ? `${session} ` : ""}${time} ${value} ${location.origin}`))
      parts.push(`${scheme} ${time}_${hex(digest)}${session ? "_u" : ""}`)
    }
    return parts.join(" ")
  }
  async function post(path, body) {
    const context = structuredClone(cfg("INNERTUBE_CONTEXT"))
    const headers = {
      "Content-Type": "application/json",
      "X-Goog-Visitor-Id": cfg("VISITOR_DATA") || context.client.visitorData,
      "X-Youtube-Bootstrap-Logged-In": "true",
      "X-Youtube-Client-Name": String(cfg("INNERTUBE_CONTEXT_CLIENT_NAME")),
      "X-Youtube-Client-Version": String(cfg("INNERTUBE_CONTEXT_CLIENT_VERSION")),
      "X-Origin": location.origin,
      "X-Goog-AuthUser": String(cfg("SESSION_INDEX") ?? 0),
      Authorization: await authorization()
    }
    const delegated = cfg("DELEGATED_SESSION_ID")
    context.user = context.user ?? {}
    if (delegated) {
      if (cfg("EXPERIMENT_FLAGS")?.pageid_as_header_web === true) headers["X-Goog-PageId"] = delegated
      else context.user.onBehalfOfUser = delegated
    }
    const answer = await fetch(`/youtubei/v1/${path}?prettyPrint=false`, { method: "POST", credentials: "include", headers, body: JSON.stringify({ ...body, context }) })
    return { status: answer.status, body: answer.ok ? await answer.json() : null }
  }
  // Tracking and image fields are large and carry no ownership signal.
  const drop = /^(trackingParams|clickTrackingParams|loggingDirectives|thumbnail|thumbnails|image|avatar|accountPhoto|email|serviceTrackingParams|responseContext|frameworkUpdates)$/
  const prune = value =>
    Array.isArray(value)
      ? value.map(prune)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([key]) => !drop.test(key))
              .map(([key, inner]) => [key, prune(inner)])
          )
        : value
  const tokenOf = raw => JSON.stringify(raw).match(/"continuationCommand":\{"token":"([^"]+)"/)?.[1] ?? JSON.stringify(raw).match(/"nextContinuationData":\{"continuation":"([^"]+)"/)?.[1]
  async function pages(path, first) {
    const all = [await post(path, first)]
    for (let page = 0; page < 5; page++) {
      const token = all.at(-1).body && tokenOf(all.at(-1).body)
      if (!token) break
      all.push(await post(path, { continuation: token }))
    }
    return all
  }
  const video = new URLSearchParams(location.search).get("v") || "jNQXAC9IVRw"
  const library = await pages("browse", { browseId: "FEplaylist_aggregation" })
  const addTo = await pages("playlist/get_add_to_playlist", { videoIds: [video], excludeWatchLater: false })
  const menu = await post("account/account_menu", {})
  // Each named title's ID, from the library or the add-to list, then that playlist's own page.
  // The innermost object that holds a playlist ID field and the title somewhere inside it.
  const idOf = title => {
    if (!title) return null
    const quoted = JSON.stringify(title)
    let found = null
    const walk = node => {
      if (!node || typeof node !== "object") return
      for (const inner of Object.values(node)) walk(inner)
      const id = node.playlistId ?? node.contentId
      if (!found && typeof id === "string" && /^PL[\w-]{10,}$/.test(id) && JSON.stringify(node).includes(quoted)) found = id
    }
    walk([library, addTo])
    return found
  }
  const labelled = Object.fromEntries(Object.entries(roles).map(([role, title]) => [role, idOf(title?.trim())]))
  const playlistPages = {}
  for (const id of Object.values(labelled)) if (id) playlistPages[id] = await post("browse", { browseId: `VL${id}` })
  const capture = prune({
    at: new Date().toISOString(),
    delegated: Boolean(cfg("DELEGATED_SESSION_ID")),
    labelled,
    named: Object.fromEntries(Object.entries(roles).map(([role, title]) => [role, Boolean(title)])),
    library,
    addTo,
    menu,
    playlistPages
  })
  const link = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(new Blob([JSON.stringify(capture)], { type: "application/json" })),
    download: "perchling-ownership-capture.json"
  })
  link.click()
  console.log("Saved perchling-ownership-capture.json. Found IDs:", Object.fromEntries(Object.entries(labelled).map(([role, id]) => [role, id ? "yes" : roles[role] ? "not found" : "skipped"])))
})()
