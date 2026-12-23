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
  let acct
  const positions = new Set()
  api.runtime.onMessage.addListener((message, sender) => {
    if (message.kind === "tab.hello") acct = message.payload.acct
    if (message.kind === "tab.queueActivity") {
      activity = true
      if (message.payload.kind === "position") positions.add(sender.tab.id)
    }
  })
  async function savingOff() {
    const stored = await api.storage.local.get("queueRestore.v1")
    const view = await call("ui.queueRecovery", { action: "read" })
    if (!view) return "no-view"
    return view.enabled === false && stored["queueRestore.v1"] === undefined ? "off" : "unexpected-save"
  }
  async function step(name) {
    const tab = await marker(name)
    await new Promise(resolve => {
      function closed(id) {
        if (id !== tab.id) return
        api.tabs.onRemoved.removeListener(closed)
        resolve()
      }
      api.tabs.onRemoved.addListener(closed)
    })
  }
  async function savedAt(seconds) {
    const order = ["synthetic03", "synthetic02", "synthetic01"]
    for (let i = 0; i < 100; i++) {
      const stored = await api.storage.local.get("queueRestore.v1")
      const queues = stored["queueRestore.v1"]?.queues
      const copy = queues?.[0]?.copy
      if (queues?.length === 1 && copy?.current?.seconds === seconds && copy.current.index === 1 && JSON.stringify(copy.order) === JSON.stringify(order)) return true
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    return false
  }
  async function exerciseSaving() {
    await step("ready")
    const initial = await savingOff()
    if (activity) return marker("activity")
    if (initial !== "off") return marker(initial)
    await step("off")
    const change = { kind: "setup-destination", acct, destination: { kind: "gather" }, expected: { setup: "none" }, playlist: "WL" }
    const result = await call("ui.change", { change })
    if (result?.outcome?.kind !== "confirmed") return marker("account-setup-failed")
    if (activity) return marker("activity")
    const enabled = await call("ui.queueRecovery", { action: "enable", value: true })
    if (!enabled?.enabled) return marker("enable-failed")
    // Each open queue sends its initial position when it receives the grant.
    for (let i = 0; i < 100 && positions.size < 2; i++) await new Promise(resolve => setTimeout(resolve, 50))
    if (positions.size !== 2) return marker("missing-queue-grant")
    await step("enabled")
    if (!(await savedAt(15))) return marker("save-failed")
    await step("saved")
    if (!(await savedAt(29))) return marker("pause-failed")
    await step("paused")
    if (!(await savedAt(63.25))) return marker("seek-failed")
    await step("seeked")
    for (let i = 0; ; i++) {
      const stored = await api.storage.local.get("queueRestore.v1")
      const queues = stored["queueRestore.v1"]?.queues
      const edited = queues?.find(q => q.copy?.current?.seconds === 41)
      if (edited) {
        if (queues.length !== 2 || edited.viewed !== null || !edited.edited || edited.copy.current.index !== 0 || JSON.stringify(edited.copy.order) !== JSON.stringify(["synthetic01", "synthetic04"]))
          return marker("wrong-native-edit")
        break
      }
      if (i === 100) return marker("missing-native-edit")
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    positions.clear()
    await step("edited")
    for (let i = 0; i < 100 && !positions.size; i++) await new Promise(resolve => setTimeout(resolve, 50))
    if (!positions.size) return marker("no-reopen-position")
    await step("reopened")
    const retained = (await api.storage.local.get("queueRestore.v1"))["queueRestore.v1"]?.queues
    if (retained?.length !== 2 || !retained.some(q => q.copy?.current?.seconds === 41 && q.viewed === null) || !retained.some(q => q.copy?.current?.seconds === 63.25)) return marker("position-lost")
    const disabled = await call("ui.queueRecovery", { action: "enable", value: false })
    if (disabled?.enabled !== false) return marker("disable-failed")
    let recreated = false
    api.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes["queueRestore.v1"]?.newValue !== undefined) recreated = true
    })
    if ((await savingOff()) !== "off") return marker("erase-failed")
    // The settings reply precedes the updated tab views.
    await new Promise(resolve => setTimeout(resolve, 1000))
    activity = false
    await step("disabled")
    await new Promise(resolve => setTimeout(resolve, 1000))
    if ((await savingOff()) !== "off" || recreated) return marker("recreated")
    return marker(activity ? "erased-with-activity" : "erased")
  }
  if ((await api.storage.local.get("queueRestore.v1"))["queueRestore.v1"] !== undefined) return marker("unexpected-default")
  for (let i = 0; i < 100; i++) {
    const scripts = await api.scripting.getRegisteredContentScripts()
    if (scripts.some(s => s.id === "pp-www" && s.js.some(file => file.endsWith("queue-client.js"))) && scripts.some(s => s.id === "pp-www-page")) {
      return exerciseSaving()
    }
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  return marker("registration-failed")
}
setup().catch(() => marker("setup-failed"))
