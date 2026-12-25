// Added to the synthetic page. Records what the page itself can see and reports it to the test host.
// Nothing here messages the extension. The key probe reads its state in the isolated world.
;(() => {
  const send = window.fetch.bind(window)
  const music = location.hostname === "music.youtube.com"
  const host = music ? "pp-music-actions[data-kind=bar]" : "pp-watch-button"
  const nativeControl = music ? "#like-button-renderer" : "#top-level-buttons-computed"
  const load = crypto.randomUUID().slice(0, 8)
  const queue = []
  let sending = false
  let sent = 0
  async function flush() {
    if (sending) return
    sending = true
    try {
      while (queue.length) {
        const batch = queue.slice(0, 50)
        await send("/__report", { method: "POST", body: JSON.stringify(batch), signal: AbortSignal.timeout(1500) })
        queue.splice(0, batch.length)
      }
    } catch {
      setTimeout(flush, 200)
    } finally {
      sending = false
    }
  }
  function report(kind, more = {}) {
    queue.push({ load, kind, n: ++sent, at: Date.now(), clock: performance.now(), ...more })
    void flush()
  }
  let bound = false
  document.addEventListener("fixture:key-bound", () => (bound = true))
  const shown = node => {
    const box = node?.getBoundingClientRect()
    return box?.width && box.height && getComputedStyle(node).visibility === "visible" ? [box.x + box.width / 2, box.y + box.height / 2] : null
  }
  // The row counts once nothing clips or covers its middle.
  const uncovered = (root, node) => {
    const at = shown(node)
    return at && node.contains(root.elementFromPoint(...at)) ? at : null
  }
  function look() {
    bound = false
    if (!document.hidden) document.dispatchEvent(new Event("fixture:sample"))
    const picker = document.querySelector("pp-picker")
    const row = picker?.shadowRoot?.querySelector('button[data-picker-row="PL_synthetic"]')
    const save = [...(document.querySelector("pp-watch-menu")?.shadowRoot?.querySelectorAll("[role=menuitem]") ?? [])].find(x => x.textContent.trim().startsWith("Save to"))
    return {
      hidden: document.hidden,
      focus: document.hasFocus(),
      site: !!shown(document.querySelector(nativeControl)),
      button: shown(document.querySelector(host)?.shadowRoot?.querySelector("button:enabled")),
      bound,
      menu: shown(save),
      picker: !!picker,
      row: row?.textContent.includes("Fixture list") ? uncovered(picker.shadowRoot, row) : null,
      counts: { ...window.fixture.counts },
      hellos: window.fixture.hellos.length,
      requests: window.fixture.requests
    }
  }
  let before = ""
  let last = 0
  function sample(kind = "state") {
    const state = look()
    const text = JSON.stringify(state)
    if (kind === "state" && text === before && performance.now() - last < (document.hidden ? 5000 : 500)) return
    before = text
    last = performance.now()
    report(kind, state)
  }
  // Frames stop in a hidden tab, and timers slow down there. Both feed the same sampler.
  setInterval(sample, 50)
  requestAnimationFrame(function frame() {
    sample()
    requestAnimationFrame(frame)
  })
  document.addEventListener("visibilitychange", () => sample(document.hidden ? "hidden" : "visible"))
  for (const kind of ["freeze", "resume"]) document.addEventListener(kind, () => report(kind))
  for (const kind of ["focus", "blur", "pageshow", "pagehide"]) window.addEventListener(kind, () => report(kind))
  for (const kind of ["mousemove", "click", "keydown"])
    window.addEventListener(
      kind,
      event => {
        if (!event.isTrusted) return
        if (kind !== "mousemove") sample()
        report(kind, {
          offset: event.screenX === undefined ? undefined : [event.screenX - event.clientX, event.screenY - event.clientY],
          target: event.target?.localName,
          code: event.code,
          alt: event.altKey
        })
      },
      true
    )
  // The host presses F9 to move to another address within the site.
  window.addEventListener("keydown", event => {
    if (event.code !== "F9" || !event.isTrusted) return
    history.pushState(null, "", location.pathname + "?v=" + (music ? "synthetic02" : "synthetic01") + "&t=" + Date.now())
    sample("visible")
    document.dispatchEvent(new CustomEvent("yt-navigate-finish", { detail: { pageType: "WATCH", endpoint: { watchEndpoint: { videoId: music ? "synthetic02" : "synthetic01" } } } }))
  })
  report("load", { agent: navigator.userAgent, ratio: devicePixelRatio, discarded: !!document.wasDiscarded })
  sample()
})()
