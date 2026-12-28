import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { configure, install, press } from "../installed-diagnostics/extension.mjs"
import { createServer } from "./server.mjs"
import { serveWeb } from "./web.mjs"

export const key = (code, rest) => ({ code, char: code.at(-1).toLowerCase(), ctrl: false, alt: true, shift: false, meta: false, ...rest })
export const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/** How many times longer than usual to wait for something to show. A busy machine needs more. */
const patience = Number(process.env.PATIENCE ?? 1)

/** Reads until `check` accepts what it finds, and says what it last saw when that never happens. */
export async function until(what, read, check, ms = 12000) {
  const end = Date.now() + ms * patience
  let seen
  for (;;) {
    seen = await read()
    if (check(seen)) return seen
    if (Date.now() > end) throw new assert.AssertionError({ message: `${what}: saw ${JSON.stringify(seen)}` })
    await wait(150)
  }
}

/** A requirement Perchling doesn't meet yet, with the ticket that will meet it. Once the check passes, the case fails until someone removes this marker. */
export async function knownGap(ticket, requirement, check) {
  try {
    await check()
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error
    console.log("KNOWN GAP", `${ticket}: ${requirement}.`, error.message.split("\n")[0])
    return
  }
  assert.fail(`"${requirement}" works now, so remove its known gap for ${ticket}`)
}
/** A promise that a case ends by hand, to hold an answer back until something else has happened. */
export function gate() {
  let open
  const opened = new Promise(resolve => (open = resolve))
  return { opened, open }
}

// These run in an extension page.
async function send(kind, payload) {
  const api = globalThis.browser ?? chrome
  const answer = await api.runtime.sendMessage({ v: 1, build: api.runtime.getManifest().version + "-production", id: crypto.randomUUID(), kind, payload })
  return answer?.result ?? answer
}
async function newWindow(url, incognito) {
  const api = globalThis.browser ?? chrome
  const made = await api.windows.create({ url, incognito })
  return { windowId: made.id, tabId: made.tabs[0].id }
}
async function reloadLast(windowId) {
  const api = globalThis.browser ?? chrome
  const tabs = await api.tabs.query({ windowId })
  await api.tabs.reload(tabs.at(-1).id)
}
async function newTab(windowId, url, active) {
  const api = globalThis.browser ?? chrome
  return (await api.tabs.create({ windowId, url, active })).id
}
async function tabsIn(windowId) {
  const api = globalThis.browser ?? chrome
  return (await api.tabs.query({ windowId })).map(({ id, url, pendingUrl, status, active }) => ({ id, url: url || pendingUrl || "about:blank", status, active }))
}
async function badgeOf(tabId) {
  const api = globalThis.browser ?? chrome
  const action = api.action
  return { text: await action.getBadgeText({ tabId }), title: await action.getTitle({ tabId }), color: [...(await action.getBadgeBackgroundColor({ tabId }))] }
}
/** The one account that has a setup, or the one a page is signed in as when none has. */
async function setupAccount(existing) {
  const api = globalThis.browser ?? chrome
  const names = Object.keys(await api.storage[existing ? "local" : "session"].get(null))
  return names.map(name => (existing ? /^doc:setup:(.+)$/ : /^view:(?:www|music):(.+)$/).exec(name)?.[1]).find(Boolean)
}
/** Reads the Diagnostics report once Check now can be pressed again. */
async function readReport() {
  for (let i = 0; i < 300; i++) {
    await new Promise(resolve => setTimeout(resolve, 50))
    if ([...document.querySelectorAll("button:enabled")].some(node => node.textContent.trim() === "Check now" && node.getAttribute("aria-disabled") !== "true"))
      return { text: document.querySelector("[data-report]").textContent, said: [...document.querySelectorAll('[role="status"] p')].map(node => node.textContent.trim()) }
  }
  throw Error("Check now never became available")
}
const textOf = selector => document.querySelector(selector)?.innerText.replace(/\s+/g, " ").trim() ?? null

/** Presses the button with exactly these words in one feature's row, once it can be used. */
async function pressInRow(feature, words) {
  for (let i = 0; i < 160; i++) {
    const found = [...document.querySelectorAll(`[data-feature-row="${feature}"] button:enabled`)].find(node => node.textContent.trim() === words)
    if (found && found.getAttribute("aria-disabled") !== "true") return found.click()
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw Error("Missing " + words)
}

function pick(site) {
  const tab = [...document.querySelectorAll('[role="tab"], [role="radio"], button')].find(node => node.textContent.trim() === site)
  tab?.click()
  return Boolean(tab)
}

/** Presses a control that a user finds by its label: a checkbox, a switch or a button. Answers whether it is on. */
async function control(label, press) {
  for (let i = 0; i < 100; i++) {
    const labelled = [...document.querySelectorAll("label")].find(node => node.querySelector("span")?.firstChild?.textContent.trim() === label)
    const found = labelled?.querySelector("input") ?? document.querySelector(`[aria-label="${label}"]`)
    if (found && !found.disabled) {
      if (press) found.click()
      return found.checked ?? found.getAttribute("aria-checked") === "true"
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw Error("Missing control " + label)
}
/** The titles in a settings card that can record a key, and those that have one. Only those offer to clear it. */
const recorders = section => {
  const titles = verb => [...document.querySelectorAll(`#${section} [aria-label^="${verb} "]`)].map(node => node.ariaLabel.slice(verb.length + 1))
  return { all: titles("Record"), withKey: titles("Clear") }
}
/** Withdraws the consent in Settings, and confirms it there. */
async function withdraw() {
  for (const words of ["Withdraw and pause everything", "Withdraw"]) {
    for (let i = 0; ; i++) {
      const found = [...document.querySelectorAll("button:enabled")].find(node => node.textContent.trim() === words)
      if (found) {
        found.click()
        break
      }
      if (i === 100) throw Error("Missing " + words)
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
}
function strike(key) {
  const facts = { key: key.char, code: key.code, altKey: key.alt, bubbles: true, cancelable: true }
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", facts))
  document.activeElement.dispatchEvent(new KeyboardEvent("keyup", { ...facts, altKey: false }))
}

/**
 * Runs in the background before the built script. `fault` names what goes wrong from now on, by message kind:
 * "unheard" is a request that never arrives, "lost" one that is carried out and whose reply is lost, "held" one that waits until the fault changes,
 * and "outdated" one that reaches the background as if the page had last seen another choice, which the background refuses.
 * `write: "refused"` makes the browser refuse to store an account's playlist choices.
 */
function prelude(api) {
  let fault = {}
  const channel = new BroadcastChannel("fixture")
  channel.onmessage = ({ data }) => {
    if (!data.fault) return
    fault = data.fault
    channel.postMessage({ taken: true })
  }
  const store = api.storage.local.set.bind(api.storage.local)
  api.storage.local.set = async items => {
    if (fault.write === "refused" && Object.keys(items).some(name => name.startsWith("doc:setup:"))) throw Error("Fixture refused this write")
    return store(items)
  }
  const listen = api.runtime.onMessage.addListener.bind(api.runtime.onMessage)
  api.runtime.onMessage.addListener = listener =>
    listen((message, sender, send) => {
      const now = () => fault[message?.kind]
      if (now() === "unheard") return void send()
      if (now() === "lost") return listener(message, sender, () => send())
      if (now() === "outdated") {
        const { request } = message.payload
        return listener({ ...message, payload: { ...message.payload, request: { ...request, expected: { setup: "live", playlist: "PL_outdated" } } } }, sender, send)
      }
      if (now() !== "held") return listener(message, sender, send)
      const wait = setInterval(() => {
        if (now() === "held") return
        clearInterval(wait)
        if (now() === "unheard") send()
        else listener(message, sender, send)
      }, 50)
      return true
    })
}
/** Sets the fault from an extension page and waits until the background knows it. */
async function setFault(fault) {
  const channel = new BroadcastChannel("fixture")
  for (let i = 0; i < 20; i++) {
    const taken = new Promise(resolve => {
      channel.onmessage = ({ data }) => data.taken && resolve(true)
      setTimeout(resolve, 250)
    })
    channel.postMessage({ fault })
    if (await taken) return channel.close()
  }
  throw Error("The background never took the fault")
}
/** The playlists every account has chosen, as the browser stores them. */
async function setups() {
  const api = globalThis.browser ?? chrome
  return Object.entries(await api.storage.local.get(null)).filter(([name]) => name.startsWith("doc:setup:"))
}
/** Whether local storage stays the same for `ms`. */
async function quiet(ms) {
  const { local } = (globalThis.browser ?? chrome).storage
  const before = JSON.stringify(await local.get(null))
  await new Promise(resolve => setTimeout(resolve, ms))
  return before === JSON.stringify(await local.get(null))
}
async function store(name, value) {
  await (globalThis.browser ?? chrome).storage.local.set({ [name]: value })
}

const amber = [194, 120, 3, 255]

/** One installed copy with its own profile and its own synthetic YouTube, for one case. */
export async function createBench(engine, { build, privateWindows, faults = false }) {
  const server = createServer()
  const web = await serveWeb(["www.youtube.com", "music.youtube.com"], server.handle)
  const { context, extension, version, close } = await install(engine, { build, proxy: web.port, privateWindows, ...(faults ? { prelude } : {}) }).catch(error => {
    web.close()
    throw error
  })
  context.setDefaultTimeout(20000 * patience)
  const bench = {
    server,
    context,
    extension,
    version,
    async close() {
      await close()
      web.close()
    },
    async setup(settings, features, scripts) {
      await extension.call(configure, settings, features, scripts)
      // The setup page leaves the first window to the checks.
      await extension.open("options.html#diagnostics")
    },
    send: (kind, payload) => extension.call(send, kind, payload),
    /** Opens a site page in a window of its own, or as a tab of `windowId`. Returns the page with its tab and window. */
    async open(url, { windowId, active = true } = {}) {
      const arrival = context.waitForEvent("page", { predicate: page => page.waitForURL(address => address.hostname.endsWith("youtube.com"), { waitUntil: "load" }).then(() => true) })
      const ids = windowId === undefined ? await extension.call(newWindow, url, false) : { windowId, tabId: await extension.call(newTab, windowId, url, active) }
      return Object.assign(await arrival, ids)
    },
    /** The text of a feature's row in Settings, under Diagnostics. */
    async rated(feature, site) {
      return (await extension.call(textOf, `[data-status="${feature}"][data-site="${site}"]`)) ?? ""
    },
    expectRating: (feature, site, rating, detail = "") =>
      until(
        `Settings rates ${feature} ${rating}`,
        () => bench.rated(feature, site),
        text => text.includes(rating) && (rating !== "Working" || !/Partly|Not working/.test(text)) && text.includes(detail),
        // Settings can read the ratings again up to 15 seconds after the page reported.
        25000
      ),
    /** Presses Check now under Diagnostics and reads the report: its lines about breakage, and what Check now said. */
    async report() {
      await extension.call(press, { button: "Check now" })
      const { text, said } = await extension.call(readReport)
      const signals = text.split("Breakage signals:\n")[1].split("\n")
      return { said, signals: signals.map(line => line.trim()).filter(line => line !== "none this session") }
    },
    badge: tabId => extension.call(badgeOf, tabId),
    async expectBadge(page, title) {
      const { color } = await until(
        "the toolbar badge",
        () => bench.badge(page.tabId),
        badge => (title !== null ? badge.text === "!" && badge.title.includes(title) : badge.text === "")
      )
      if (title !== null) assert.deepEqual(color, amber)
    },
    /** The addresses open in a window, from left to right. */
    tabs: async windowId => (await extension.call(tabsIn, windowId)).map(tab => tab.url),
    tabIds: async windowId => (await extension.call(tabsIn, windowId)).map(tab => tab.id),
    /** Opens a window with these addresses, the first one in front. It works where Playwright sees no page, as in a private window. */
    async window(urls, { incognito = false } = {}) {
      const [first, ...rest] = urls
      const { windowId } = await extension.call(newWindow, first, incognito)
      for (const url of rest) await extension.call(newTab, windowId, url, false)
      await bench.loaded(windowId, urls.length, urls.filter(url => url === "about:blank").length)
      return windowId
    },
    loaded: (windowId, count, blank = 0) =>
      until(
        `${count} tabs load`,
        () => extension.call(tabsIn, windowId),
        tabs => tabs.length === count && tabs.every(tab => tab.status === "complete") && tabs.filter(tab => tab.url === "about:blank").length === blank
      ),
    addTab: (windowId, url) => extension.call(newTab, windowId, url, false),
    reloadLast: windowId => extension.call(reloadLast, windowId),
    /** Opens Settings at a section in a new tab, lets `use` change it, and closes it. */
    async settings(section, use) {
      const tab = await extension.tab("options.html#" + section)
      try {
        return await use({
          press: label => tab.call(control, label, true),
          expectOn: (label, on) =>
            until(
              `${label} is ${on ? "on" : "off"} in Settings`,
              () => tab.call(control, label, false),
              seen => seen === on
            ),
          /** Expects exactly these titles to have a key. The recorders render after the rest of the card. */
          expectKeys: (titles, assigned) =>
            until(
              `only ${assigned.join(", ") || "nothing"} has a key in Settings`,
              () => tab.call(recorders, section),
              seen => isDeepStrictEqual(seen.all.toSorted(), titles.toSorted()) && isDeepStrictEqual(seen.withKey, assigned)
            ),
          async record(label, key) {
            await tab.call(control, "Record " + label, true)
            await wait(150)
            await tab.call(strike, key)
          }
        })
      } finally {
        await tab.close()
      }
    },
    async withdraw() {
      const tab = await extension.tab("options.html#privacy")
      await tab.call(withdraw)
      await wait(1500)
      await tab.close()
    },
    /** Changes the one signed-in account's playlist for a kind of save, or for `{ kind: "shortcut", shortcut }`, from `before` to `playlist`. `null` means no playlist, and `undefined` an account without any choice yet. */
    async destination(target, before, playlist) {
      const destination = typeof target === "string" ? { kind: target } : target
      const acct = await until("the account has its setup", () => extension.call(setupAccount, before !== undefined), Boolean)
      const expected = before === undefined ? { setup: "none" } : { setup: "live", playlist: before }
      const answer = await bench.send("ui.change", { change: { kind: "setup-destination", acct, destination, expected, playlist } })
      assert.deepEqual(answer?.outcome, { kind: "confirmed", playlist }, JSON.stringify(answer))
    },
    /** What goes wrong in the background from now on, see `prelude`. */
    fault: fault => extension.call(setFault, fault),
    /** The one account's stored choices, or null when it has none. */
    async stored() {
      const [first] = await extension.call(setups)
      return first?.[1].data ?? null
    },
    /**
     * Leaves the account's choices in a form nobody can read. Answers the way back. Only the background writes storage (ADR-0006), and it stops its store when another write
     * lands inside one of its own. A new setup can start a check of the account's name, so this waits until the background has written nothing for half a second.
     */
    async breakStored() {
      await until("the background's writes are done", () => extension.call(quiet, 500), Boolean)
      const [[name, value]] = await extension.call(setups)
      await extension.call(store, name, "unreadable")
      return { still: async () => (await extension.call(setups))[0]?.[1] === "unreadable", repair: () => extension.call(store, name, value) }
    },
    /** Opens the toolbar popup over a page's window, lets `use` read and press in it, and closes it. `known` is false where Perchling can't name the account. */
    async popup(windowId, site, use, { known = server.signedIn } = {}) {
      const tab = await extension.popup(windowId)
      try {
        await until("the popup shows its features", () => tab.call(textOf, "[data-popup]"), Boolean)
        await until("the popup's " + site + " tab", () => tab.call(pick, site), Boolean)
        // The popup shows a status once it knows the page's account.
        if (known)
          await until(
            "the popup knows the account",
            () => tab.call(textOf, "[data-popup]"),
            text => /(Fixture|Unnamed) account/.test(text)
          )
        await wait(300)
        const row = feature => tab.call(textOf, `[data-feature-row="${feature}"]`)
        return await use({
          row,
          text: () => tab.call(textOf, "[data-popup]"),
          /** The warning under the popup's header, or null. A gather's own result can take the place of the row's warning, never of this one. */
          strip: () => tab.call(textOf, "[data-strip]"),
          press: (feature, words) => tab.call(pressInRow, feature, words),
          expect: (feature, ...words) =>
            until(
              `the popup's ${feature} row says ${words.join(" + ")}`,
              () => row(feature),
              text => words.every(word => text?.includes(word)),
              40000
            ),
          expectQuiet: feature =>
            until(
              `the popup's ${feature} row has no warning`,
              () => row(feature),
              text => text !== null && !/working|can't|cannot/i.test(text)
            )
        })
      } finally {
        await tab.close()
      }
    }
  }
  return bench
}
