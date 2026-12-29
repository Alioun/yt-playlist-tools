import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { launch, until } from "./driver.mjs"

const html = await readFile(new URL("site.html", import.meta.url), "utf8")
const messages = JSON.parse(await readFile(new URL("../../../src/public/_locales/en/messages.json", import.meta.url), "utf8"))
const text = key => messages[key].message
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

const sites = {
  www: { origin: "https://www.youtube.com/*", host: "pp-watch-button", button: "watch-button", keys: "shortcuts", video: "synthetic01", next: "synthetic03", other: "music" },
  music: { origin: "https://music.youtube.com/*", host: "pp-music-actions[data-kind=bar]", button: "music-actions", keys: "music-keys", video: "synthetic02", next: "synthetic04", other: "www" }
}
const account = createHash("sha256").update("synthetic-account").digest("base64url").slice(0, 16)

/** Agrees to a set of features in the disposable profile. */
async function agree({ data, setup, progress, selected, account }) {
  const build = api.runtime.getManifest().version + "-production"
  const ask = async (kind, payload) => (await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind, payload }))?.result
  if ((await ask("ui.heldAgree", { action: "read" }))?.kind !== "not-held") return "profile not ready"
  const record = data => ({ v: 1, gen: "seed", by: "fixture", at: 1, data })
  await api.storage.local.set({ "doc:settings": record(data), ["doc:setup:" + account]: record(setup), ...progress })
  let answer
  // The disclosure's version differs between builds, and the background refuses any other.
  for (const displayedVersion of [1, 2, 3]) {
    answer = await ask("ui.change", { change: { kind: "first-run-agree", displayedVersion, selected, syncOn: false, attempt: 1 } })
    if (answer?.outcome?.reason !== "update-needed") break
  }
  return answer?.outcome?.kind === "agreed" ? null : "agreement: " + (answer?.outcome?.reason ?? answer?.outcome?.kind)
}

/** The bucket a video's remembered progress is kept in. */
function progressKey(video) {
  let hash = 0x811c9dc5
  for (const letter of video) hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193)
  return `progress:${account}:${hash & 15}`
}

/** One case's profile, with everything it opened. */
class Bench {
  tabs = []
  /** Pages the case itself opens in a tab it didn't open with `open`. */
  others = 0
  timing = null
  /** How long each input took, for the trace. */
  times = []
  constructor(host, site, exercise) {
    Object.assign(this, { host, site, exercise, facts: sites[site], other: sites[site].other })
  }

  async setup({ automatic = false, progress = {} } = {}) {
    const picker = { code: "KeyP", char: "p", ctrl: false, alt: true, shift: false, meta: false }
    const save = { code: "KeyS", char: "s", ctrl: false, alt: false, shift: true, meta: false }
    const problem = await this.host.agent(agree, {
      account,
      progress,
      selected: ["watch-button", "shortcuts", "music-actions", "music-keys", ...(automatic ? ["auto-add", "gather"] : [])],
      data: {
        shortcuts: { preset: true, music: true, picker, list: [{ id: "save01", key: save, label: "", watchLaterOnEveryAccount: false }] },
        musicKeys: { preset: true, keys: { picker } },
        musicActions: { preset: true, buttons: { bar: true } },
        ...(automatic ? { autoAdd: { pct: 5 }, gather: { to: "playlist", close: true, auto: { unvisited: true, after: "1h", background: true, count: true, n: 5 } } } : {})
      },
      setup: {
        label: null,
        autoAdd: automatic ? [{ pl: "PL_synthetic", takes: "both" }] : [],
        targets: { save01: "PL_synthetic" },
        quickSave: null,
        musicSave: null,
        gather: automatic ? "PL_synthetic" : null,
        marks: {}
      }
    })
    if (problem) throw Error("setup, " + problem)
    await until(async () => (await this.scripts()).length === 4, "setup, the scripts weren't registered")
    await this.quiet()
  }

  async scripts(site) {
    const all = await this.host.agent(async () => (await api.scripting.getRegisteredContentScripts()).map(({ id, js }) => ({ id, js })))
    return site ? all.filter(({ id }) => id === "pp-" + site || id === `pp-${site}-page`).sort((a, b) => (a.id < b.id ? -1 : 1)) : all
  }
  async unregister(site = this.site) {
    await this.host.agent(async site => {
      await api.scripting.unregisterContentScripts({ ids: ["pp-" + site, `pp-${site}-page`] })
    }, site)
  }

  async open(site = this.site, { query = "", video = sites[site].video, incognito = false } = {}) {
    const number = String(this.tabs.length + 1)
    const url = `https://${site}.youtube.com/watch?v=${video}&tab=${number}${query}`
    const tab = { site, number, url, uses: 0, expected: { documents: 1, writes: 0, adds: 0 }, ...(await this.host.open(url, incognito)) }
    this.tabs.push(tab)
    return tab
  }
  /** How often the tab loaded a page. Its number stays in the address when it moves to another video. */
  documents(tab) {
    return this.host.documents.filter(url => new URL(url).searchParams.get("tab") === tab.number).length
  }
  counts(tab) {
    return tab.page.evaluate(() => window.fixture.counts)
  }
  hellos(tab) {
    return tab.page.evaluate(() => window.fixture.hellos.length)
  }
  start(tab) {
    return tab.page.evaluate(() => window.fixture.start())
  }
  starts(tab) {
    return this.host.inTab(tab.tab, () => globalThis.fixtureStarts)
  }
  focus(tab) {
    return tab.page.evaluate(() => window.dispatchEvent(new Event("focus")))
  }
  /** Comes back to the tab from another one. Headless pages can stay visible, so the page also gets the focus event. */
  async back(tab) {
    await this.host.activate(this.blank)
    await this.host.activate(tab.tab)
    await this.start(tab)
    await this.focus(tab)
  }
  async addBlank() {
    this.blank = await this.host.agent(async () => (await api.tabs.getCurrent()).id)
  }

  /** Uses the button and the key once each. Both have to open the playlists once, and within five seconds after a failure. */
  async works(tab, stage, { select = false, deadline = true } = {}) {
    // The background remembers playlists across tabs and saves, and then it doesn't ask the page.
    const cached = tab.expected.writes > 0 || this.tabs.some(other => other !== tab && other.uses > 0)
    await this.exercise(tab.page, tab.site, stage, tab.uses++, { lostReply: select, quiet: true, cached })
    if (select) Object.assign(tab.expected, { writes: 1, adds: 1 })
    const { button, key } = await tab.page.evaluate(() => window.fixture.timing)
    this.times.push([stage, tab.site, Math.round(button.readyMs), Math.round(button.playlistMs), Math.round(key.playlistMs)].join(" "))
    if (deadline) for (const [name, { playlistMs }] of Object.entries({ button, key })) assert.ok(playlistMs <= 5000, `${stage}, the ${name} took ${Math.round(playlistMs)} ms`)
    return { button, key }
  }
  /** Nothing of ours is on the page and nothing answers. */
  async dead(tab, stage) {
    const before = await this.counts(tab)
    await tab.page.keyboard.press("Alt+p")
    await tab.page.keyboard.press("Shift+S")
    await wait(700)
    const found = []
    if ((await tab.page.locator(sites[tab.site].host).count()) > 0) found.push("a control is on the page")
    if ((await tab.page.locator("pp-picker").count()) > 0) found.push("the picker opened")
    for (const [name, count] of Object.entries(await this.counts(tab))) if (count !== before[name]) found.push(`${name} went from ${before[name]} to ${count}`)
    assert.ok(found.length === 0, `${stage}: ${found.join(", ")}`)
  }

  /** Waits until the background has had nothing to do for a while and says where its log ends. */
  async quiet(ms = 1200) {
    let length = -1
    let since = Date.now()
    await until(
      async () => {
        const now = (await this.host.log()).length
        if (now !== length) since = Date.now()
        length = now
        return Date.now() - since >= ms
      },
      "the background stayed busy",
      15000
    )
    return length
  }
  /** What the background did since `mark`. Every request reaches two listeners, which the log counts as one. */
  async since(mark) {
    const seen = []
    for (const fact of await this.host.log(mark)) {
      const last = seen.findLast(({ call }) => call === "message")
      if (fact.call === "message" && last && !last.twice && last.kind === fact.kind && last.tab === fact.tab && fact.at - last.at < 15) last.twice = true
      else seen.push({ ...fact })
    }
    const count = match => seen.filter(fact => Object.entries(match).every(([key, value]) => fact[key] === value))
    // The picker and the page's jobs load on their first use, so they're no repair.
    const files = match => count({ call: "executeScript", ...match }).flatMap(({ file }) => (file && !/popovers|jobs/.test(file) ? [file] : []))
    return { all: seen, count, files }
  }
  async idle(mark, stage) {
    const { all } = await this.since(mark)
    assert.deepEqual(
      all.map(({ at, ...fact }) => fact),
      [],
      stage + " used the background"
    )
  }

  async popup(tab) {
    await this.host.activate(tab.tab)
    // The page's clock has to run before the popup's.
    await this.start(tab)
    await this.host.agent(async tab => {
      const { windowId } = await api.tabs.get(tab)
      await api.action.openPopup({ windowId })
    }, tab.tab)
  }
  /**
   * Waits until the background tells the popup that the tab is ready. While the popup's repair asks for settings again,
   * the tab refuses presses, and a refused press would count as the one press. The clock keeps running meanwhile.
   */
  repaired(mark) {
    return until(async () => (await this.since(mark)).count({ call: "answer", to: "ui.recover", result: "ready" }).length > 0, "the popup never reported the tab as ready", 10000)
  }
  async repair(tab) {
    const mark = (await this.host.log()).length
    await this.popup(tab)
    await this.repaired(mark)
  }
  popupText() {
    return this.host.agent(() => {
      const view = api.extension.getViews({ type: "popup" })[0]
      if (!view?.document.body) return null
      return { text: view.document.body.innerText, buttons: [...view.document.querySelectorAll("button:enabled")].map(button => button.textContent.trim()) }
    })
  }
  popupSays(key, ms = 6000) {
    return until(async () => ((await this.popupText())?.text ?? "").includes(text(key)), "the popup never said: " + text(key), ms)
  }
  popupOffers(key, ms = 6000) {
    return until(async () => (await this.popupText())?.buttons.includes(text(key)), "the popup never offered " + text(key), ms)
  }
  async popupClick(key) {
    await this.popupOffers(key)
    await this.host.agent(label => {
      for (const view of api.extension.getViews({ type: "popup" })) [...view.document.querySelectorAll("button:enabled")].find(button => button.textContent.trim() === label).click()
    }, text(key))
  }
  async closePopup() {
    await this.host.agent(() => {
      for (const view of api.extension.getViews({ type: "popup" })) view.close()
    })
    await until(async () => (await this.popupText()) === null, "the popup stayed open")
  }

  /** Keeps settings from the site's tabs, both the answers and the views the background sends by itself. */
  withhold(action, site = this.site) {
    return this.host.rules([
      { match: { call: "message", kind: "tab.hello", site }, action },
      { match: { call: "sendMessage", kind: "bg.view", site }, action }
    ])
  }
  /** Opens a tab whose settings never arrive and waits until its own two attempts are over. */
  async unconfirmed(site = this.site, options) {
    await this.withhold("drop", site)
    const mark = (await this.host.log()).length
    const tab = await this.open(site, options)
    await until(async () => (await this.since(mark)).count({ kind: "tab.hello", recovery: true }).length === 1, "the delayed recheck never asked for settings", 8000)
    await wait(2300)
    assert.equal(await this.confirmed(tab), false)
    return tab
  }
  /** Gets ready to switch the tested features. Only the settings page and the popup may, so the messages come from that page. */
  async prepareTurn(on) {
    const settings = await this.host.agent(async () => {
      const { id } = await api.tabs.create({ url: api.runtime.getURL("options.html"), active: false })
      while (api.extension.getViews({ type: "tab", tabId: id })[0]?.document.readyState !== "complete") await new Promise(resolve => setTimeout(resolve, 50))
      return id
    })
    return async () => {
      const outcomes = await this.host.agent(
        async ([settings, features, value]) => {
          const view = api.extension.getViews({ type: "tab", tabId: settings })[0]
          const { runtime } = view.browser?.runtime?.id ? view.browser : view.chrome
          const outcomes = []
          for (const feature of features) {
            const answer = await runtime.sendMessage({
              v: 1,
              build: runtime.getManifest().version + "-production",
              id: crypto.randomUUID(),
              kind: "ui.change",
              payload: { change: { kind: "feature", feature, value } }
            })
            outcomes.push(answer?.result?.outcome?.kind ?? JSON.stringify(answer))
          }
          return outcomes
        },
        [settings, [...new Set(["shortcuts", this.facts.button, this.facts.keys])], on]
      )
      assert.ok(
        outcomes.every(kind => kind === "confirmed"),
        "the switch wasn't saved: " + outcomes.join(", ")
      )
      return () => this.host.agent(settings => api.tabs.remove(settings), settings)
    }
  }
  async turn(on) {
    const close = await (await this.prepareTurn(on))()
    await close()
  }
  /** A late reply only tests something while the page still waits for it, which it does for two seconds. */
  async inTime(mark, tab) {
    const { count } = await this.since(mark)
    const [asked] = count({ call: "message", kind: "tab.hello", tab: tab.tab })
    const [reply] = count({ call: "reply", to: "tab.hello", tab: tab.tab })
    const [answer] = count({ call: "answer", to: "tab.hello", tab: tab.tab })
    assert.equal(reply.empty, false, "the held reply was empty")
    if (!answer || answer.at - asked.at > 1900) throw new Unproven(`the late reply left after ${answer?.at - asked.at} ms, when the page had given up`)
  }
  /** Whether the tab has confirmed settings and a live key. The page's observer answers, so this works without site access. */
  bound(tab) {
    return tab.page.evaluate(() => {
      let bound = false
      document.addEventListener("fixture:key-bound", () => (bound = true), { once: true })
      document.dispatchEvent(new Event("fixture:sample"))
      return bound
    })
  }
  confirmed(tab) {
    return this.host.inTab(tab.tab, () => globalThis.__pp?.core?.link.confirmed ?? null)
  }

  /** What each page looks like, for the trace of a failure. */
  async state() {
    const states = []
    for (const tab of this.tabs) {
      const read = async () => ({
        site: tab.site,
        page: await tab.page.evaluate(() => ({
          hidden: document.hidden,
          focused: document.hasFocus(),
          ours: [...document.querySelectorAll("*")].flatMap(element => (element.localName.startsWith("pp-") ? [element.localName + (element.checkVisibility() ? "" : " unseen")] : [])),
          hellos: window.fixture.hellos.length,
          counts: window.fixture.counts,
          timing: window.fixture.timing
        })),
        core: await this.host.inTab(tab.tab, () => {
          const { core, loaded } = globalThis.__pp ?? {}
          return {
            loaded: [...(loaded?.keys() ?? [])],
            disposed: core?.disposed,
            confirmed: core?.link.confirmed,
            features: core?.link.view?.features.map(({ id }) => id),
            statuses: core?.link.view?.statuses,
            page: core?.page.state.kind,
            keys: core?.link.view ? core.keys.missing(core.link.view) : null,
            starts: globalThis.fixtureStarts
          }
        })
      })
      states.push(await Promise.race([read(), wait(3000).then(() => "no answer")]).catch(error => String(error).slice(0, 200)))
    }
    return states
  }

  /** Whether anything happened that nobody asked for. Null when a page can't be read any more. */
  async unsafe() {
    try {
      const open = await this.host.agent(async () => (await api.tabs.query({})).map(tab => tab.id))
      for (const tab of this.tabs) {
        if (!open.includes(tab.tab)) return "a tab was closed"
        // A discarded tab's page never answers.
        const { writes, adds, wrongItem, playback } = await Promise.race([this.counts(tab), wait(5000).then(() => Promise.reject(Error("no answer")))])
        if (writes > tab.expected.writes || adds > tab.expected.adds) return "a video was added"
        if (wrongItem > 0) return "a request named something else"
        if (playback > 0) return "playback was changed"
        if (this.documents(tab) > tab.expected.documents) return "the page was reloaded"
      }
      const known = this.tabs.reduce((sum, tab) => sum + this.documents(tab), this.others)
      if (this.host.documents.length > known) return "a page was opened"
      return false
    } catch {
      return null
    }
  }
}

/** Every case's options for its profile, and the steps that prove it. A step that doesn't hold throws. */
const cases = {
  // Ten returns to a healthy tab wake nothing, ask nothing and read no registration.
  "healthy-return": async t => {
    await t.addBlank()
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    const before = await t.starts(tab)
    await t.quiet(6000)
    await t.host.stopBackground()
    const mark = (await t.host.log()).length
    for (let i = 0; i < 10; i++) await t.back(tab)
    await wait(1500)
    await t.idle(mark, "a healthy return")
    assert.deepEqual(await t.starts(tab), before, "a feature started again")
    await t.start(tab)
    await t.works(tab, "after ten returns")
  },

  // A fresh background that serves a routine request reads no registration, looks for no tabs and probes no files.
  "routine-wake": async t => {
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    await t.quiet()
    await t.host.stopBackground()
    const mark = (await t.host.log()).length
    await t.start(tab)
    await t.works(tab, "a fresh background")
    await wait(1000)
    const { count } = await t.since(mark)
    assert.equal(count({ call: "start" }).length, 1, "the background didn't start again")
    assert.ok(count({ call: "message" }).length > 0, "no routine request came")
    for (const match of [{ call: "getRegisteredContentScripts" }, { call: "query", scan: true }, { call: "executeScript" }]) assert.deepEqual(count(match), [], "a routine start checked for repairs")
  },

  // One site's registration fails at browser start. The other completes, a routine wake changes nothing, the popup repairs.
  registration: {
    options: { restarts: true },
    async run(t) {
      const complete = await t.scripts(t.site)
      for (const site of [t.site, t.other]) await t.unregister(site)
      await t.host.rules([{ match: { call: "registerContentScripts", site: t.site }, action: "reject" }])
      const before = (await t.host.log()).length
      await t.host.restart()
      await until(async () => (await t.scripts(t.other)).length === 2, "the other site's registration didn't complete")
      await until(async () => (await t.since(before)).count({ call: "registerContentScripts", site: t.site }).length > 0, "the affected site was never tried")
      await t.quiet()
      assert.deepEqual(await t.scripts(t.site), [], "the affected site was registered")
      await t.host.rules([])
      const other = await t.open(t.other)
      // The browser has only just started, and nothing of this site needed a repair.
      await t.works(other, "the other site", { deadline: false })
      await t.quiet()
      await t.host.stopBackground()
      const mark = (await t.host.log()).length
      await t.start(other)
      await t.works(other, "the other site after a routine wake")
      assert.deepEqual((await t.since(mark)).count({ call: "getRegisteredContentScripts" }), [])
      assert.deepEqual(await t.scripts(t.site), [], "a routine wake registered the affected site")
      const tab = await t.open()
      assert.equal(await t.hellos(tab), 0)
      await t.repair(tab)
      await t.works(tab, "the popup on the affected site")
      assert.deepEqual(await t.scripts(t.site), complete)
    }
  },

  // A missing registration survives refreshes. The popup repairs it, and the next refresh loads by itself.
  refresh: async t => {
    const complete = await t.scripts(t.site)
    const others = await t.scripts(t.other)
    await t.unregister()
    const tab = await t.open()
    tab.expected.documents = 3
    await tab.page.reload()
    await wait(800)
    assert.equal(await t.hellos(tab), 0, "the page half answered without a registration")
    await t.dead(tab, "without a registration")
    assert.deepEqual(await t.scripts(t.site), [])
    const mark = (await t.host.log()).length
    await t.repair(tab)
    await t.works(tab, "the popup")
    const { count } = await t.since(mark)
    assert.deepEqual(
      count({ call: "registerContentScripts" }).map(({ site }) => site),
      [t.site]
    )
    assert.deepEqual(count({ call: "updateContentScripts" }), [])
    assert.deepEqual(await t.scripts(t.site), complete)
    assert.deepEqual(await t.scripts(t.other), others)
    await t.closePopup()
    await tab.page.reload()
    tab.uses = 0
    await t.works(tab, "the next refresh")
    assert.equal(t.documents(tab), 3)
  },

  // Every file is still marked as loaded, but the connection behind the marks is gone.
  "stale-marker": async t => {
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    const marked = await t.host.inTab(tab.tab, () => {
      globalThis.__pp.core.dispose()
      return [...globalThis.__pp.loaded.keys()]
    })
    assert.ok(marked.length >= 4, "the markers are gone")
    await t.dead(tab, "with the connection gone")
    await t.repair(tab)
    await t.works(tab, "the popup")
    assert.deepEqual(await t.starts(tab), Object.fromEntries(Object.keys(await t.starts(tab)).map(id => [id, 2])))
    assert.equal(t.documents(tab), 1)
  },

  // The page's first answer gets lost. One recheck recovers, and two lost answers wait for a new return.
  "page-link": async t => {
    await t.addBlank()
    const mark = await t.quiet()
    const tab = await t.open(t.site, { query: "&stall=1" })
    await t.works(tab, "the first answer lost", { select: true })
    const [first, second, third] = await tab.page.evaluate(() => window.fixture.hellos)
    assert.equal(third, undefined, "a third attempt started")
    assert.ok(second - first >= 2900, `the recheck came after ${Math.round(second - first)} ms`)
    assert.equal((await t.since(mark)).count({ kind: "tab.hello", recovery: true }).length, 1)
    const silent = await t.open(t.site, { query: "&stall=2" })
    await until(async () => (await t.hellos(silent)) === 2, "the recheck never came", 8000)
    await wait(3300)
    assert.equal(await t.hellos(silent), 2, "a third attempt started")
    await t.dead(silent, "after two lost answers")
    await t.back(silent)
    await t.works(silent, "a new return")
    assert.equal(await t.hellos(silent), 3)
  },

  // Settings stay missing on return. Two attempts of two seconds, a second apart, each with one wake at most.
  settings: async t => {
    await t.addBlank()
    const tab = await t.unconfirmed()
    await t.host.stopBackground()
    let mark = (await t.host.log()).length
    await t.back(tab)
    await wait(8500)
    const { count } = await t.since(mark)
    const asked = count({ kind: "tab.hello", recovery: true })
    assert.equal(asked.length, 2, `${asked.length} attempts instead of two`)
    // The page's clock shows when each attempt began. A cold background only logs its request later.
    const [began, again] = (await tab.page.evaluate(() => window.fixture.hellos)).slice(-2)
    const gap = Math.round(again - began)
    assert.ok(gap >= 2900 && gap <= 3700, `the attempts were ${gap} ms apart`)
    assert.ok(count({ call: "start" }).length <= 2, "an attempt woke the background twice")
    assert.equal(count({ kind: "tab.hello", recovery: false }).length, 0)
    assert.deepEqual(await t.counts(tab), { menus: 0, pickers: 0, writes: 0, wrongItem: 0, playback: 0, membership: 0, adds: 0 })
    mark = (await t.host.log()).length
    await t.back(tab)
    await until(async () => (await t.since(mark)).count({ kind: "tab.hello", recovery: true }).length === 1, "the return asked nothing")
    await wait(2100)
    await t.host.rules([])
    await t.works(tab, "settings arriving at the recheck")
    assert.equal((await t.since(mark)).count({ kind: "tab.hello", recovery: true }).length, 2)
  },

  // The tab answers a ping, yet its settings were never confirmed. A return still asks for them.
  "ping-without-settings": async t => {
    await t.addBlank()
    const tab = await t.unconfirmed()
    await t.host.rules([])
    const pong = await t.host.agent(async tab => {
      const build = api.runtime.getManifest().version + "-production"
      return (await api.tabs.sendMessage(tab, { v: 1, build, id: crypto.randomUUID(), kind: "bg.ping", payload: {} }))?.result
    }, tab.tab)
    assert.equal(pong?.site, t.site, "the tab didn't answer the ping")
    assert.equal(await t.confirmed(tab), false, "the ping confirmed the settings")
    const mark = (await t.host.log()).length
    await t.back(tab)
    await t.works(tab, "the return")
    assert.equal((await t.since(mark)).count({ kind: "tab.hello", recovery: true }).length, 1)
    assert.equal(await t.confirmed(tab), true)
  },

  // One feature's first start fails. Only that feature starts again.
  "feature-start": async t => {
    const mark = await t.quiet()
    const tab = await t.open(t.site, { query: "&fail=" + t.facts.button })
    await t.works(tab, "the second start")
    const starts = await t.starts(tab)
    assert.equal(starts[t.facts.button], 2)
    delete starts[t.facts.button]
    assert.ok(Object.keys(starts).length > 0)
    for (const [feature, times] of Object.entries(starts)) assert.equal(times, 1, feature + " started again")
    assert.deepEqual((await t.since(mark)).files(), [], "files were loaded again")
  },

  // The site draws its button row again during playback. Only the lost control comes back.
  "replaced-controls": async t => {
    await t.addBlank()
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    await tab.page.evaluate(() => window.fixture.play(20))
    await t.quiet()
    const before = await t.starts(tab)
    const mark = (await t.host.log()).length
    await tab.page.evaluate(() => {
      window.fixture.replace()
      window.fixture.start()
    })
    await tab.page.waitForFunction(host => window.fixture.sample(host), t.facts.host)
    assert.equal(await tab.page.locator(t.facts.host).count(), 1)
    assert.deepEqual((await t.since(mark)).count({ kind: "tab.hello" }), [])
    assert.deepEqual((await t.since(mark)).count({ call: "executeScript" }), [])
    await t.works(tab, "the new row")
    assert.deepEqual(await t.starts(tab), before, "a feature started again")
    assert.equal(await t.hellos(tab), 1)
    assert.ok((await tab.page.evaluate(() => window.fixture.position())) > 20.5, "playback stopped")
  },

  // Returns pile up while one site's answer is held through both attempts.
  overlap: async t => {
    await t.addBlank()
    const tab = await t.unconfirmed()
    const mark = (await t.host.log()).length
    await t.back(tab)
    const other = await t.open(t.other)
    const using = t.works(other, "the other site meanwhile")
    using.catch(() => {})
    for (let i = 0; i < 20; i++) {
      await tab.page.evaluate(() => {
        window.dispatchEvent(new Event("focus"))
        document.dispatchEvent(new Event("visibilitychange"))
      })
      await wait(120)
    }
    await using
    await wait(5500)
    const asked = (await t.since(mark)).count({ kind: "tab.hello", recovery: true, tab: tab.tab })
    assert.equal(asked.length, 2, `${asked.length} attempts instead of two`)
    await t.popup(tab)
    await t.popupOffers("pop_retry", 9000)
    await t.host.rules([])
    await t.start(tab)
    const retried = (await t.host.log()).length
    await t.popupClick("pop_retry")
    await t.repaired(retried)
    await t.works(tab, "Retry")
  },

  // The popup opens over a tab without code or registration, then over one that lacks a single file.
  popup: async t => {
    const other = await t.open(t.other)
    await t.works(other, "the other tab", { deadline: false })
    const others = await t.scripts(t.other)
    const complete = await t.scripts(t.site)
    const file = complete.flatMap(({ js }) => js).find(name => name.includes("feature-") && !name.includes("shortcuts"))
    await t.unregister()
    const tab = await t.open()
    assert.equal(await t.hellos(tab), 0)
    let mark = await t.quiet()
    const seen = { other: await t.starts(other), hellos: await t.hellos(other) }
    await t.repair(tab)
    const whole = await t.works(tab, "nothing loaded")
    assert.deepEqual(await t.scripts(t.site), complete)
    const untouched = async () => {
      const { count, files } = await t.since(mark)
      assert.deepEqual(files({ tab: other.tab }), [], "files were loaded into the other tab")
      assert.deepEqual(count({ kind: "tab.hello", tab: other.tab }), [], "the other tab started a recovery")
      assert.deepEqual({ other: await t.starts(other), hellos: await t.hellos(other) }, seen, "the other tab changed")
    }
    await untouched()
    await t.closePopup()

    await t.host.agent(
      async ([site, file]) => {
        const [script] = await api.scripting.getRegisteredContentScripts({ ids: ["pp-" + site] })
        await api.scripting.updateContentScripts([{ id: script.id, js: script.js.filter(name => name !== file) }])
      },
      [t.site, file]
    )
    // The tab notices the gap itself, so its own two attempts have to fail before the popup's turn.
    await t.host.rules([{ match: { call: "executeScript", file }, action: "reject" }])
    const partial = await t.open()
    await wait(6500)
    await t.host.rules([])
    mark = await t.quiet()
    await t.repair(partial)
    const single = await t.works(partial, "one file missing")
    assert.deepEqual((await t.since(mark)).files(), [file])
    await untouched()
    assert.deepEqual(await t.scripts(t.site), complete)
    assert.deepEqual(await t.scripts(t.other), others)
    // The slower of the two popups counts.
    const slower = input => Math.ceil(Math.max(whole[input].playlistMs, single[input].playlistMs))
    t.timing = {
      ready: true,
      buttonMs: slower("button"),
      keyMs: slower("key"),
      clicks: Math.max(whole.button.presses, single.button.presses),
      keys: Math.max(whole.key.presses, single.key.presses),
      rescue: false
    }
  },

  // The tab doesn't answer. The popup says so, loads nothing on a guess, and leaves the reload to the user.
  "silent-tab": async t => {
    const other = await t.open(t.other)
    await t.works(other, "the other tab", { deadline: false })
    const complete = await t.scripts(t.site)
    await t.unregister()
    const tab = await t.open()
    await tab.page.evaluate(() => window.fixture.play(20))
    const silence = [{ match: { call: "executeScript", tab: tab.tab }, action: "hold" }]
    await t.host.rules(silence)
    const mark = (await t.host.log()).length
    await t.popup(tab)
    await until(
      async () => {
        const shown = await t.popupText()
        const asked = (await t.since(mark)).count({ kind: "ui.recover" })
        if (shown?.buttons.includes(text("pop_retry"))) {
          assert.equal(asked.length, 2, "Retry came before the delayed recheck")
          assert.ok(asked[1].at - asked[0].at >= 1000, "the recheck wasn't delayed")
          return true
        }
        return false
      },
      "the popup never offered Retry",
      10000
    )
    await t.popupSays("pop_unverified")
    assert.ok(!(await t.popupText()).buttons.includes(text("toast_action_reload")), "Reload came before Retry")
    const injected = async () => (await t.since(mark)).files()
    assert.deepEqual(await injected(), [], "files were loaded into a silent tab")

    await t.popupClick("pop_retry")
    await t.popupSays("pop_reloadWarning")
    assert.deepEqual(await injected(), [], "files were loaded into a silent tab")
    await t.popupClick("recovery_cancel")
    await until(async () => !(await t.popupText()).text.includes(text("pop_unverified")), "Cancel left the warning")
    const position = await tab.page.evaluate(() => window.fixture.position())
    await wait(700)
    assert.ok((await tab.page.evaluate(() => window.fixture.position())) > position, "playback stopped")
    assert.equal(t.documents(tab), 1)
    await t.closePopup()

    // Retry finds the gap once the tab answers.
    await t.popup(tab)
    await t.popupOffers("pop_retry", 9000)
    await t.host.rules([])
    await wait(300)
    await t.start(tab)
    const retried = (await t.host.log()).length
    await t.popupClick("pop_retry")
    await t.repaired(retried)
    await t.works(tab, "Retry with a confirmed gap")
    assert.deepEqual(await t.scripts(t.site), complete)
    await t.closePopup()

    // Silent again, and this time the user reloads.
    await t.host.inTab(tab.tab, () => globalThis.__pp.core.dispose())
    await t.host.rules(silence)
    await t.popup(tab)
    await t.popupOffers("pop_retry", 9000)
    await t.popupClick("pop_retry")
    await t.popupOffers("toast_action_reload", 9000)
    tab.expected.documents = 2
    tab.uses = 0
    const loaded = tab.page.waitForEvent("load")
    await t.popupClick("toast_action_reload")
    await loaded
    await t.host.rules([])
    await t.works(tab, "the chosen reload")
    assert.equal(t.documents(tab), 2)
    assert.equal(t.documents(other), 1, "another tab was reloaded")
  },

  // The background itself doesn't answer the popup.
  "silent-background": async t => {
    await t.unregister()
    const tab = await t.open()
    await t.quiet()
    const tabs = () => t.host.agent(async () => (await api.tabs.query({})).length)
    const before = await tabs()
    await t.host.rules([{ match: { call: "message" }, action: "hold" }])
    for (const line of ["pop_serviceMissing", "pop_serviceReport"]) {
      await t.popup(tab)
      await t.popupSays(line, 12000)
      const { buttons } = await t.popupText()
      for (const key of ["toast_action_reload", "pop_retry"]) assert.ok(!buttons.includes(text(key)), "the popup offered " + text(key))
      await t.closePopup()
    }
    assert.equal(await tabs(), before, "a tab was opened or closed")
    assert.equal(t.documents(tab), 1)
    await t.dead(tab, "with a silent background")
    await t.host.rules([])
    await t.repair(tab)
    await t.works(tab, "the reopened popup")
  },

  // Settings come late after a background restart. A blocked press is explained and never repeated.
  restart: {
    setup: t => ({ automatic: true, progress: { [progressKey(t.facts.next)]: { [t.facts.next]: { len: 120, parts: [[0, 30]], at: Date.now() } } } }),
    async run(t) {
      const first = await t.open()
      await t.works(first, "baseline", { deadline: false })
      await t.quiet()
      await t.host.rules([{ match: { call: "message", kind: "tab.hello" }, action: "hold" }])
      await t.host.stopBackground()
      const tab = await t.open(t.site, { video: t.facts.next })
      const button = tab.page.locator(t.facts.host).locator("button").first()
      await button.waitFor()
      assert.equal(await t.confirmed(tab), false, "the settings were confirmed")
      const explained = () => tab.page.getByText(text("site_waitForSettings"))
      await button.click()
      await explained().first().waitFor()
      await tab.page.keyboard.press("Alt+p")
      await tab.page.keyboard.press("Shift+S")
      assert.ok(await button.isVisible(), "the control went away")
      const nothing = { menus: 0, pickers: 0, writes: 0, wrongItem: 0, playback: 0, membership: 0, adds: 0 }
      assert.deepEqual(await t.counts(tab), nothing, "a blocked press did something")
      await t.host.rules([])
      await until(() => t.confirmed(tab), "the settings never arrived", 8000)
      await wait(2000)
      assert.deepEqual(await t.counts(tab), nothing, "the settings repeated a press or added the video")
      await until(async () => (await explained().count()) === 0, "the explanation stayed")
      await t.start(tab)
      await t.works(tab, "a fresh press")
      if (t.site === "www") {
        // Auto-add runs on YouTube alone. It has reached its goal and still needs a second of real playback.
        Object.assign(tab.expected, { writes: 1, adds: 1 })
        assert.equal((await t.counts(tab)).writes, 0)
        await tab.page.evaluate(() => window.fixture.play(40))
        await until(async () => (await t.counts(tab)).writes === 1, "fresh playback added nothing", 6000)
        await wait(1000)
        assert.equal((await t.counts(tab)).writes, 1)
      }
    }
  },

  // The tab changes while a settings reply is out. The late reply brings nothing back.
  "late-reply": async t => {
    await t.addBlank()
    /** Leaves a tab with a finished reply on hold, makes the prepared change and only then lets the reply go. */
    const late = async prepare => {
      const tab = await t.unconfirmed()
      const change = await prepare(tab)
      await t.withhold("hold")
      const mark = (await t.host.log()).length
      await t.back(tab)
      await until(async () => (await t.since(mark)).count({ call: "reply", to: "tab.hello", tab: tab.tab, empty: false }).length > 0, "the return got no reply")
      await change()
      await t.host.rules([])
      await wait(1500)
      await t.quiet(2500)
      await t.inTime(mark, tab)
      return tab
    }
    const moved = await late(tab => () => tab.page.evaluate(next => window.fixture.navigate(next), t.facts.next))
    await t.start(moved)
    await t.works(moved, "the new video")
    assert.equal(await moved.page.locator(t.facts.host).count(), 1)
    assert.equal(t.documents(moved), 1, "the page was reloaded")

    // The page notices another account when YouTube answers a request. The popup's own check is out by then.
    const switched = await t.open()
    await switched.page.waitForFunction(host => window.fixture.sample(host), t.facts.host)
    await switched.page.evaluate(() => window.fixture.hold())
    await switched.page.keyboard.press("Alt+p")
    await until(async () => (await t.counts(switched)).membership === 1, "the shortcut asked nothing")
    await wait(500)
    await t.withhold("hold")
    const mark = (await t.host.log()).length
    await t.popup(switched)
    await until(async () => (await t.since(mark)).count({ call: "reply", to: "tab.hello", tab: switched.tab, empty: false }).length > 0, "the popup's recovery got no reply")
    await switched.page.evaluate(() => {
      window.ytcfg.get = key => ({ LOGGED_IN: true, DATASYNC_ID: "another-fixture" })[key]
      window.fixture.release()
    })
    await switched.page.locator(t.facts.host).waitFor({ state: "detached" })
    await switched.page.locator("pp-picker").waitFor({ state: "detached" })
    await t.host.rules([])
    await wait(3500)
    await t.inTime(mark, switched)
    await t.dead(switched, "after an account change")
    await t.closePopup()

    await t.dead(await late(() => t.prepareTurn(false)), "with the features off")
    await t.turn(true)
    await t.quiet()

    // The settings saved after the switch start the features early. The lost access takes them away, and the late reply brings none back.
    const revoked = await late(async tab => {
      await tab.page.locator(t.facts.host).waitFor()
      return t.host.prepareRevoke(t.facts.origin, sites[t.other].origin)
    })
    await t.dead(revoked, "after a late reply without access")
    assert.equal(await t.bound(revoked), false, "the late reply confirmed settings without access")
  },

  // An open tab after an update, first with the old handlers gone and then with old code that may still run.
  update: async t => {
    const tab = await t.open()
    await t.works(tab, "before the update", { deadline: false })
    await t.quiet()
    await t.host.update()
    await t.host.activate(tab.tab)
    await t.start(tab)
    await until(async () => (await t.hellos(tab)) > 1, "the open tab never got the new build", 15000)
    await t.works(tab, "the open tab after the update")
    assert.equal(await tab.page.locator(t.facts.host).count(), 1)
    Object.assign(tab.expected, { writes: 1, adds: 1 })
    await tab.page.keyboard.press("Shift+S")
    await until(async () => (await t.counts(tab)).writes > 0, "the save shortcut did nothing")
    await wait(1000)
    assert.equal((await t.counts(tab)).writes, 1, "two handlers answered")
    assert.equal(t.documents(tab), 1)

    await t.unregister()
    const old = await t.open()
    await t.host.inTab(
      old.tab,
      site => {
        const build = "0.0.1-production"
        globalThis.__pp = { core: { build, site, disposed: false, define() {} }, loaded: new Map([["core-" + site, build]]) }
      },
      t.site
    )
    const mark = (await t.host.log()).length
    await t.popup(old)
    await t.popupOffers("pop_retry", 9000)
    await t.popupClick("pop_retry")
    await t.popupSays("pop_reloadWarning", 9000)
    assert.deepEqual((await t.since(mark)).files(), [], "files were loaded beside old code")
    assert.equal(await t.hellos(old), 0)
    old.expected.documents = 2
    const loaded = old.page.waitForEvent("load")
    await t.popupClick("toast_action_reload")
    await loaded
    await t.works(old, "the chosen reload")
    assert.equal(t.documents(old), 2)
  },

  // The browser unloads the tab. Nothing brings it back before the user does.
  discarded: {
    setup: () => ({ automatic: true }),
    async run(t) {
      await t.addBlank()
      const tab = await t.open()
      await t.works(tab, "baseline", { deadline: false })
      await t.quiet()
      await t.host.activate(t.blank)
      await t.host.agent(async tab => {
        await api.tabs.discard(tab)
      }, tab.tab)
      const state = () => t.host.agent(async part => (await api.tabs.query({})).filter(tab => tab.url?.includes(part)).map(({ id, discarded }) => ({ id, discarded })), tab.url.slice(20))
      await until(async () => (await state())[0]?.discarded, "the browser didn't discard the tab")
      await t.host.stopBackground()
      const other = await t.open(t.other)
      await t.works(other, "the other site", { deadline: false })
      await wait(1000)
      const [{ id, discarded }] = await state()
      assert.ok(discarded, "the tab was restored by itself")
      assert.equal(t.documents(tab), 1)
      tab.tab = id
      tab.expected.documents = 2
      tab.uses = 0
      await t.host.activate(id)
      await until(() => t.documents(tab) === 2, "the browser didn't restore the tab")
      tab.page = await t.host.direct(tab.url)
      await t.works(tab, "the restored tab")
      assert.equal(t.documents(tab), 2)
    }
  },

  // The browser shows a page it kept. The features on it carry on, each once.
  "cached-page": {
    options: { cache: true },
    setup: () => ({ automatic: true }),
    async run(t) {
      const tab = await t.open()
      await t.works(tab, "baseline", { deadline: false })
      await t.quiet()
      const before = await t.starts(tab)
      const away = `https://${t.site}.youtube.com/watch?v=${t.facts.next}&tab=away`
      tab.page = await t.host.direct(tab.url)
      t.others = 1
      const go = work => tab.page.evaluate(work, away)
      await go(url => {
        setTimeout(() => (location.href = url), 0)
      })
      await until(() => go(url => location.href === url && document.readyState === "complete").catch(() => false), "the other page never came", 15000)
      await wait(800)
      await tab.page.evaluate(() => setTimeout(() => history.back(), 0))
      await until(() => tab.page.evaluate(() => window.fixture.cached === true).catch(() => false), "the browser loaded the page again")
      await t.start(tab)
      await t.works(tab, "the kept page")
      assert.equal(await tab.page.locator(t.facts.host).count(), 1)
      assert.deepEqual(await t.starts(tab), before, "a feature started again")
      assert.equal(t.documents(tab), 1)
    }
  },

  // The user switched the features off.
  disabled: async t => {
    await t.addBlank()
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    await t.turn(false)
    await tab.page.locator(t.facts.host).waitFor({ state: "detached" })
    const mark = await t.quiet()
    for (const page of [tab, await t.open()]) {
      await t.back(page)
      await wait(1500)
      await t.dead(page, "switched off, a return")
      await t.popup(page)
      await wait(4000)
      await t.dead(page, "switched off, the popup")
      assert.ok(!(await t.popupText()).text.includes(text("pop_unverified")), "the popup warned about a switch")
      await t.closePopup()
    }
    const files = (await t.since(mark)).files()
    assert.deepEqual(
      files.filter(file => file.includes(t.facts.button)),
      [],
      "a switched off feature was loaded"
    )
  },

  // The user took the site's access away in the browser.
  revoked: async t => {
    await t.addBlank()
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    const others = await t.scripts(t.other)
    await (
      await t.host.prepareRevoke(t.facts.origin, sites[t.other].origin)
    )()
    await until(async () => (await t.scripts(t.site)).length === 0, "the site stayed registered")
    const mark = await t.quiet()
    const fresh = await t.open()
    assert.equal(await t.hellos(fresh), 0)
    await t.back(fresh)
    await wait(1500)
    await t.dead(fresh, "without access, a return")
    await t.popup(fresh)
    await wait(4000)
    await t.dead(fresh, "without access, the popup")
    await t.closePopup()
    assert.deepEqual((await t.since(mark)).count({ call: "executeScript" }), [], "a repair ran without access")
    assert.deepEqual(await t.scripts(t.site), [])
    assert.deepEqual(await t.scripts(t.other), others)
    await t.works(await t.open(t.other), "the other site")
    await t.back(tab)
    await wait(1500)
    await t.dead(tab, "without access, the tab that was open")
    // Both tabs work again without a reload, the one that ran before and the one that opened without access.
    await t.host.grant(t.facts.origin)
    // The browser gave the second page no observer, because it had no access when it loaded.
    await t.host.agent(tabId => api.scripting.executeScript({ target: { tabId }, files: ["fixture-observe.js"] }), fresh.tab)
    for (const [page, stage] of [
      [tab, "with access again, the tab that was open"],
      [fresh, "with access again, the tab opened without it"]
    ]) {
      await t.back(page)
      await t.works(page, stage)
    }
  },

  // Another account signs in on the open page. The page stays off until it loads again.
  "account-change": async t => {
    await t.addBlank()
    const tab = await t.open()
    await t.works(tab, "baseline", { deadline: false })
    await tab.page.evaluate(() => {
      window.ytcfg.get = key => ({ LOGGED_IN: true, DATASYNC_ID: "another-fixture" })[key]
    })
    const requests = () => tab.page.evaluate(() => window.fixture.requests)
    const before = await requests()
    await tab.page.keyboard.press("Alt+p")
    await tab.page.locator(t.facts.host).waitFor({ state: "detached" })
    await tab.page.locator("pp-picker").waitFor({ state: "detached" })
    assert.equal((await tab.page.evaluate(() => window.fixture.blocked)).length, 1, "the account guard didn't answer")
    assert.equal(await requests(), before, "a request went out for the other account")
    await t.back(tab)
    await wait(3500)
    await t.dead(tab, "after a return")
    await t.popup(tab)
    await wait(4500)
    await t.dead(tab, "after the popup")
    assert.equal(await requests(), before, "a request went out for the other account")
    await t.closePopup()
    tab.expected.documents = 2
    tab.uses = 0
    await tab.page.reload()
    await t.works(tab, "a new page load")
  },

  // Recovery works in a private window, and nothing about it is kept.
  private: {
    options: { privateWindows: true },
    async run(t) {
      const kept = () => t.host.agent(async () => ({ local: await api.storage.local.get(null), session: await api.storage.session.get(null) }))
      const before = await kept()
      const mark = (await t.host.log()).length
      const secret = "privateVid1"
      const tab = await t.unconfirmed(t.site, { video: secret, incognito: true })
      await t.host.rules([])
      await wait(300)
      await t.start(tab)
      await t.focus(tab)
      await t.works(tab, "a return in the private window")
      await t.host.inTab(tab.tab, () => globalThis.__pp.core.dispose())
      await t.repair(tab)
      await t.works(tab, "the popup in the private window")
      await t.closePopup()
      // A breakage signal from the tab, which the background keeps for that window alone.
      const heard = await t.host.inTab(
        tab.tab,
        async site => {
          const now = Date.now()
          const signal = {
            site,
            feature: null,
            job: "membership",
            route: null,
            kind: "rejected",
            watchId: null,
            shape: null,
            clientVersion: null,
            pageType: "watch",
            count: 1,
            firstSeen: now,
            lastSeen: now
          }
          const payload = { acct: globalThis.__pp.core.link.view.acct, request: { reports: [{ kind: "signal", signal, evidence: "job", online: true, answered: true }] } }
          const { runtime } = globalThis.browser?.runtime?.id ? browser : chrome
          return (await runtime.sendMessage({ v: 1, build: globalThis.__pp.core.build, id: crypto.randomUUID(), kind: "tab.health", payload }))?.result
        },
        t.site
      )
      assert.equal(heard, true, "the background refused the signal")
      await t.quiet()
      const { count } = await t.since(mark)
      assert.deepEqual(count({ kind: "tab.lastView", tab: tab.tab }), [], "the private tab asked for the kept view")
      const after = await kept()
      assert.deepEqual(after, before, "the private tab changed storage")
      const report = await t.host.agent(async () => {
        const build = api.runtime.getManifest().version + "-production"
        return (await api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind: "ui.diagnostics", payload: { check: false } }))?.result
      })
      assert.deepEqual(report, { kind: "diagnostics", signals: [], checks: [], tabs: { www: false, music: false } }, "the report knows of the private tab")
      t.report = report
    }
  },

  // Presses during a failure stay unanswered. Afterwards one press makes one write.
  "no-replay": {
    setup: () => ({ automatic: true }),
    async run(t) {
      await t.addBlank()
      const tab = await t.unconfirmed()
      await t.back(tab)
      const button = tab.page.locator(t.facts.host).locator("button").first()
      if (await button.isVisible()) await button.click()
      for (let i = 0; i < 2; i++) {
        await tab.page.keyboard.press("Shift+S")
        await tab.page.keyboard.press("Alt+p")
      }
      await t.host.rules([])
      await t.back(tab)
      await until(() => t.confirmed(tab), "the settings never arrived", 8000)
      await wait(2500)
      assert.deepEqual(await t.counts(tab), { menus: 0, pickers: 0, writes: 0, wrongItem: 0, playback: 0, membership: 0, adds: 0 }, "a press was replayed")
      await t.start(tab)
      await t.works(tab, "a fresh press")
      for (let write = 1; write <= 2; write++) {
        // The same video is on the playlist by then, so the second press is for the next one.
        if (write === 2) {
          await tab.page.evaluate(next => window.fixture.navigate(next), t.facts.next)
          await wait(1500)
        }
        Object.assign(tab.expected, { writes: write, adds: write })
        await tab.page.keyboard.press("Shift+S")
        await until(async () => (await t.counts(tab)).writes >= write, "the save shortcut did nothing")
        await wait(1000)
        assert.equal((await t.counts(tab)).writes, write, "one press wrote more than once")
      }
    }
  }
}

/** The host was too slow for the failure to happen, so the case says nothing about the build. */
class Unproven extends Error {}

const CASE_MS = 120_000

export const forced = Object.keys(cases)

async function runCase(engine, site, name, output, exercise, trace) {
  const id = `${engine}.${site}.forced.${name}`
  const { options, setup, run } = typeof cases[name] === "function" ? { run: cases[name] } : cases[name]
  const row = { id, result: "inconclusive", unsafe: null, timing: name === "popup" ? { ready: null, buttonMs: null, keyMs: null, clicks: null, keys: null, rescue: null } : null }
  let host, bench, reason
  const facts = []
  let states = []
  try {
    host = await launch(engine, output, html, options)
    bench = new Bench(host, site, exercise)
    // Until the steps start, a problem says nothing about the build.
    await bench.setup(setup?.(bench))
    let limit
    try {
      await Promise.race([run(bench), new Promise((_, reject) => (limit = setTimeout(() => reject(Error("the case didn't end")), CASE_MS)))])
      row.result = "pass"
    } catch (error) {
      row.result = error instanceof Unproven ? "inconclusive" : "fail"
      reason = error
    } finally {
      clearTimeout(limit)
    }
    if (trace && reason) states = await bench.state()
    if (trace && reason)
      facts.push(
        ...(await bench.since(0).then(
          ({ all }) => all,
          () => []
        ))
      )
    const unsafe = await bench.unsafe()
    row.unsafe = unsafe === null ? null : unsafe !== false
    if (unsafe) reason ??= Error(unsafe)
    if (unsafe) row.result = "fail"
    if (unsafe === null && row.result === "pass") row.result = "inconclusive"
    if (bench.timing) row.timing = bench.timing
  } catch (error) {
    reason = error
  } finally {
    await host?.close()
  }
  if (trace) for (const time of bench?.times ?? []) console.log("  ", id, time)
  if (trace && reason) {
    const last = facts.at(-1)?.at
    for (const { at, ...fact } of facts.slice(-60)) console.log("  ", at - last, JSON.stringify(fact))
    for (const state of states) console.log("   page", JSON.stringify(state))
    console.log(reason.stack)
  }
  const lines = reason?.stack?.match(/(?:forced|driver|check-browser)\.mjs:\d+/g) ?? []
  console.log(id, row.result, ...(reason ? [`(${reason.message.split("\n").slice(0, 3).join(" ").slice(0, 300)}, ${[...new Set(lines)].slice(0, 4).join(" ")})`] : []))
  return row
}

/** Runs the chosen cases, both browsers at once, and says how each one went. */
export async function runForced(exercise) {
  const { values } = parseArgs({
    options: {
      forced: { type: "boolean" },
      browser: { type: "string", multiple: true, default: ["firefox", "chromium"] },
      site: { type: "string", multiple: true, default: Object.keys(sites) },
      case: { type: "string", multiple: true, default: forced },
      output: { type: "string", default: ".output" },
      json: { type: "string" },
      jobs: { type: "string", default: "1" },
      trace: { type: "boolean", default: false }
    }
  })
  const plan = values.browser.flatMap(browser => values.site.flatMap(site => values.case.map(name => ({ browser, site, name }))))
  for (const { browser, site, name } of plan) assert.ok(["firefox", "chromium"].includes(browser) && sites[site] && cases[name], `Unknown case ${browser}.${site}.forced.${name}`)
  const rows = []
  const lanes = values.browser.flatMap(browser => {
    const queue = plan.filter(next => next.browser === browser)
    return Array.from({ length: Number(values.jobs) }, async () => {
      for (let next; (next = queue.shift());) rows.push(await runCase(next.browser, next.site, next.name, resolve(values.output), exercise, values.trace))
    })
  })
  await Promise.all(lanes)
  const order = new Map(plan.map(({ browser, site, name }, i) => [`${browser}.${site}.forced.${name}`, i]))
  rows.sort((a, b) => order.get(a.id) - order.get(b.id))
  const passed = rows.filter(row => row.result === "pass").length
  console.log(`${passed} of ${rows.length} passed`)
  if (values.json) await writeFile(values.json, JSON.stringify(rows, null, 2) + "\n")
  if (passed !== rows.length) process.exitCode = 1
}
