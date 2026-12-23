const api = globalThis.browser ?? chrome
const marker = name => api.tabs.create({ url: "https://setup.invalid/" + name })
async function call(kind, payload) {
  const build = api.runtime.getManifest().version + "-production"
  const answer = await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind, payload })
  return answer?.result
}

async function setup() {
  if (location.pathname === "/onboarding.html") {
    const change = { kind: "first-run-agree", displayedVersion: 2, selected: ["watch-button", "queue-button"], syncOn: false, attempt: 1 }
    const result = await call("ui.change", { change })
    if (result?.outcome?.kind !== "agreed") return marker("agreement-failed")
    location.replace(api.runtime.getURL("/options.html"))
    return
  }
  let activity = false
  api.runtime.onMessage.addListener(message => {
    if (message.kind === "tab.queueActivity") activity = true
  })
  async function savingOff() {
    const view = await call("ui.queueRecovery", { action: "read" })
    const stored = await api.storage.local.get("queueRestore.v1")
    if (!view) return "no-view"
    if (activity) return "activity"
    return view.enabled === false && stored["queueRestore.v1"] === undefined ? "off" : "unexpected-save"
  }
  if ((await api.storage.local.get("queueRestore.v1"))["queueRestore.v1"] !== undefined) return marker("unexpected-default")
  for (let i = 0; i < 100; i++) {
    const scripts = await api.scripting.getRegisteredContentScripts()
    if (scripts.some(s => s.id === "pp-www" && s.js.some(file => file.endsWith("queue-client.js"))) && scripts.some(s => s.id === "pp-www-page")) {
      const ready = await marker("ready")
      api.tabs.onRemoved.addListener(async id => {
        if (id === ready.id) await marker(await savingOff())
      })
      return
    }
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  return marker("registration-failed")
}
setup().catch(() => marker("setup-failed"))
