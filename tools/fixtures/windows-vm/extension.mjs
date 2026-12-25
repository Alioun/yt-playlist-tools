// Prepares a disposable copy of a built extension. Everything except the onboarding page, Music's access and one read-only probe stays as built.
import { cpSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// Replaces the onboarding page. It sends the consent request that the real page sends, then opens the two tabs of the test.
async function configure(url) {
  const api = globalThis.browser ?? chrome
  const tell = text => fetch("https://www.youtube.com/__setup", { method: "POST", body: text })
  try {
    const build = api.runtime.getManifest().version + "-production"
    let ready
    for (let i = 0; i < 100 && ready?.result?.kind !== "not-held"; i++) {
      await new Promise(done => setTimeout(done, 100))
      ready = await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind: "ui.heldAgree", payload: { action: "read" } }).catch(() => undefined)
    }
    if (ready?.result?.kind !== "not-held") throw Error("Profile not ready")
    const picker = { code: "KeyP", char: "p", ctrl: false, alt: true, shift: false, meta: false }
    const data = { shortcuts: { preset: true, music: true, picker }, musicKeys: { preset: true, keys: { picker } }, musicActions: { preset: true, buttons: { bar: true } } }
    await api.storage.local.set({ "doc:settings": { v: 1, gen: "seed", by: "fixture", at: 1, data } })
    const change = { kind: "first-run-agree", displayedVersion: 1, selected: ["watch-button", "shortcuts", "music-actions", "music-keys"], syncOn: false, attempt: 1 }
    const answer = await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind: "ui.change", payload: { change } })
    if (answer?.result?.outcome?.kind !== "agreed") throw Error("Agreement failed")
    for (let i = 0; (await api.scripting.getRegisteredContentScripts()).length !== 4; i++) {
      if (i === 100) throw Error("Registration failed")
      await new Promise(done => setTimeout(done, 50))
    }
    const old = await api.tabs.query({})
    await api.tabs.create({ url, index: 0, active: true })
    await api.tabs.create({ url: "https://setup.invalid/other", index: 1, active: false })
    await tell("ready")
    await api.tabs.remove(old.map(tab => tab.id))
  } catch (error) {
    await tell("failed: " + error.message)
  }
}

// Runs in the extension's isolated world and only reads. It reports a live Alt+P binding without sending a command.
function observeKey() {
  document.addEventListener("fixture:sample", () => {
    const core = globalThis.__pp?.core
    const view = core?.link.view
    if (!view || core.disposed || !core.link.confirmed || core.page.state.kind !== "ready") return
    const options = view.features.find(feature => feature.id === (view.site === "music" ? "music-keys" : "shortcuts"))?.options
    const binding = view.site === "music" ? options?.keys.picker : options?.picker
    if (binding?.code === "KeyP" && binding.alt && !core.keys.missing(view)) document.dispatchEvent(new Event("fixture:key-bound"))
  })
}

export function prepare(from, to, url) {
  cpSync(from, to, { recursive: true })
  const file = join(to, "manifest.json")
  const manifest = JSON.parse(readFileSync(file, "utf8"))
  manifest.host_permissions.push(...manifest.optional_host_permissions)
  delete manifest.optional_host_permissions
  manifest.content_scripts = [...(manifest.content_scripts ?? []), { matches: manifest.host_permissions, js: ["observe-key.js"] }]
  writeFileSync(file, JSON.stringify(manifest))
  writeFileSync(join(to, "observe-key.js"), `(${observeKey.toString()})()`)
  writeFileSync(join(to, "onboarding.html"), '<!doctype html><script defer src="fixture.js"></script>')
  writeFileSync(join(to, "fixture.js"), `void (${configure.toString()})(${JSON.stringify(url)})`)
  return manifest.version
}
