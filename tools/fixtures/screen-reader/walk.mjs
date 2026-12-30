// Walks the installed popup and settings with NVDA and records what it says at each stop.
// Usage: node walk.mjs <chromium|firefox> <extension folder> <output file> <page or scenario>...
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { nvda } from "@guidepup/guidepup"
import axe from "axe-core"
import { chromium } from "playwright"
import { profile, replies, playlists } from "./data.mjs"
import { scenarios } from "./scenarios.mjs"

const [engine, folder, output, ...pages] = process.argv.slice(2)
const path = resolve(folder)
const log = []
const note = entry => {
  log.push(entry)
  console.log(JSON.stringify(entry))
}

// Answers only the questions that need a signed-in YouTube tab. The rest goes to the real background.
function answer({ replies, playlists }) {
  if (!/^(chrome|moz)-extension:$/.test(location.protocol)) return
  const api = globalThis.browser?.runtime ? globalThis.browser : chrome
  api.permissions.contains = async () => true
  api.permissions.request = async () => true
  const send = api.runtime.sendMessage.bind(api.runtime)
  api.runtime.sendMessage = async (message, ...rest) => {
    const { payload, ...envelope } = message ?? {}
    let result = replies[envelope.kind]
    if (envelope.kind === "ui.playlists") {
      const { operation } = payload
      result = payload.action === "open" ? { kind: "open", operation, cached: { rows: playlists, at: Date.now() }, freshness: "fresh", refresh: null } : { kind: "released", operation }
    }
    return result ? { ...envelope, result } : send(message, ...rest)
  }
}

function describe() {
  let el = document.activeElement
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
  window.srKeys ??= (addEventListener("keydown", event => event.isTrusted && window.srKeys.push(event.key), true), [])
  const keys = window.srKeys.splice(0)
  if (!el || el === document.body || el === document.documentElement) return { keys, tag: "body" }
  axe.setup(document)
  const name = axe.commons.text.accessibleText(el)
  const role = axe.commons.aria.getRole(el)
  axe.teardown()
  const style = getComputedStyle(el)
  const box = el.getBoundingClientRect()
  const top = document.elementFromPoint(Math.min(innerWidth - 1, box.x + box.width / 2), Math.min(innerHeight - 1, box.y + box.height / 2))
  window.srSeen ??= new Map()
  if (!window.srSeen.has(el)) window.srSeen.set(el, window.srSeen.size)
  return {
    keys,
    id: window.srSeen.get(el),
    tag: el.localName,
    role,
    name,
    checked: el.getAttribute("aria-checked") ?? (/^(checkbox|radio)$/.test(el.type) ? String(el.checked) : undefined),
    expanded: el.getAttribute("aria-expanded") ?? undefined,
    popup: el.getAttribute("aria-haspopup") ?? undefined,
    pressed: el.getAttribute("aria-pressed") ?? undefined,
    label: el.closest("dialog[open],[role$=dialog]")?.getAttribute("aria-labelledby") ?? undefined,
    current: el.getAttribute("aria-current") ?? undefined,
    disabled: el.disabled || el.getAttribute("aria-disabled") === "true" || undefined,
    value: "value" in el && el.localName !== "button" ? el.value : undefined,
    dialog: !!el.closest("dialog[open],[role$=dialog]") || undefined,
    ring: (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none",
    seen: box.width > 0 && box.bottom > 0 && box.top < innerHeight && (el.contains(top) || !!top?.contains(el))
  }
}

async function openChromium() {
  const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), "sr-")), {
    channel: "chromium",
    headless: false,
    viewport: null,
    args: ["--force-renderer-accessibility", "--start-maximized", `--disable-extensions-except=${path}`, `--load-extension=${path}`]
  })
  await context.route(/^https?:/, route => route.abort())
  if (!process.env.REAL) await context.addInitScript(answer, { replies, playlists })
  const page = context.pages().find(p => p.url().endsWith("/onboarding.html")) ?? (await context.waitForEvent("page"))
  await page.waitForURL("**/onboarding.html")
  for (const other of context.pages()) if (other !== page) await other.close()
  const origin = page.url().slice(0, page.url().lastIndexOf("/"))
  return {
    version: context.browser()?.version() ?? "chromium",
    evaluate: expression => page.evaluate(expression),
    async goto(file) {
      await page.goto("about:blank")
      await page.goto(origin + "/" + file)
      await page.bringToFront()
    },
    close: () => context.close()
  }
}

async function openFirefox() {
  // Preload scripts don't run in extension pages, so the synthetic answers load from a file at the top of each page.
  if (!process.env.REAL) {
    await writeFile(join(path, "answers.js"), `(${answer})(${JSON.stringify({ replies, playlists })})`)
    for (const file of ["popup.html", "options.html", "onboarding.html"]) {
      const html = await readFile(join(path, file), "utf8")
      await writeFile(join(path, file), html.replace(/<head>/, '<head><script src="/answers.js"></script>'))
    }
  }
  const home = await mkdtemp(join(tmpdir(), "sr-"))
  await writeFile(
    join(home, "user.js"),
    Object.entries({
      "browser.shell.checkDefaultBrowser": false,
      "browser.aboutwelcome.enabled": false,
      "datareporting.policy.dataSubmissionEnabled": false,
      "browser.startup.homepage_override.mstone": "ignore",
      "termsofuse.bypassNotification": true,
      "network.proxy.type": 1,
      "network.proxy.http": "127.0.0.1",
      "network.proxy.http_port": 9,
      "network.proxy.ssl": "127.0.0.1",
      "network.proxy.ssl_port": 9,
      "extensions.openPopupWithoutUserGesture.enabled": true
    })
      .map(([key, value]) => `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});\n`)
      .join("")
  )
  const child = spawn(process.env.FIREFOX, ["-no-remote", "-profile", home, "--remote-debugging-port=0", "--remote-allow-system-access", "about:blank"], {
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
    stdio: "ignore"
  })
  let port
  for (let tries = 0; !port && tries < 120; tries++) {
    await sleep(500)
    port = await readFile(join(home, "WebDriverBiDiServer.json"), "utf8").then(text => JSON.parse(text).ws_port, () => undefined)
  }
  assert(port, "Firefox did not open its remote port")
  const socket = new WebSocket(`ws://127.0.0.1:${port}/session`)
  await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)))
  const waiting = new Map()
  socket.onmessage = event => {
    const reply = JSON.parse(event.data)
    waiting.get(reply.id)?.(reply)
    waiting.delete(reply.id)
  }
  let id = 0
  async function command(method, params) {
    const reply = await new Promise((done, fail) => {
      waiting.set(++id, done)
      socket.send(JSON.stringify({ id, method, params }))
      setTimeout(() => fail(Error(method + " timed out")), 30000).unref()
    })
    assert.equal(reply.type, "success", method + ": " + reply.message)
    return reply.result
  }
  const { capabilities } = await command("session.new", { capabilities: {} })
  await command("webExtension.install", { extensionData: { type: "path", path } })
  let page
  for (let tries = 0; !page && tries < 60; tries++) {
    await sleep(250)
    page = (await command("browsingContext.getTree", {})).contexts.find(c => c.url.startsWith("moz-extension:") && c.url.endsWith("/onboarding.html"))
  }
  const context = page.context
  for (const other of (await command("browsingContext.getTree", {})).contexts) if (other.context !== context) await command("browsingContext.close", { context: other.context })
  const origin = page.url.slice(0, page.url.lastIndexOf("/"))
  async function evaluate(expression) {
    const reply = await command("script.evaluate", { expression: `(async()=>JSON.stringify(await (${expression}))??"null")()`, target: { context }, awaitPromise: true, userActivation: true })
    assert.equal(reply.type, "success", reply.exceptionDetails?.text)
    return JSON.parse(reply.result.value)
  }
  return {
    version: "firefox " + capabilities.browserVersion,
    evaluate,
    async goto(file) {
      await command("browsingContext.navigate", { context, url: "about:blank", wait: "complete" })
      await command("browsingContext.navigate", { context, url: origin + "/" + file, wait: "complete" })
    },
    async close() {
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" })
      await sleep(1000)
    }
  }
}

const speech = async key => {
  await nvda.clearSpokenPhraseLog()
  await nvda.press(key, { capture: true })
  return (await nvda.spokenPhraseLog()).join(" | ")
}

const browser = await (engine === "firefox" ? openFirefox() : openChromium())
await nvda.start({ capture: true })
note({ engine, version: browser.version, nvda: nvda.version })
const look = () => browser.evaluate(`(${describe})()`)

async function open(file) {
  await browser.goto(file)
  await browser.evaluate(`(async()=>{${axe.source}\n;await new Promise(r=>setTimeout(r,1500));return 1})()`)
  await look()
}
// Browser toolbars take the first keys. F6 moves between them and the page.
async function enter() {
  for (let tries = 0; tries < 6; tries++) {
    await speech("Shift")
    if ((await look()).keys.length) return
    note({ toolbar: await speech("F6") })
  }
  throw Error("The keyboard never reached the page")
}

// The words on screen in status and dialog boxes, and the focused control of the page or of the open toolbar popup.
const around = () => browser.evaluate(`(() => {
  const api = globalThis.browser?.extension ? globalThis.browser : chrome
  const popup = api.extension.getViews({ type: "popup" })[0]
  const doc = popup?.document ?? document
  const el = doc.activeElement
  const status = [...doc.querySelectorAll("[role=status],[role=alert],[role=alertdialog],[aria-live]")].map(x => x.textContent.replace(/\\s+/g, " ").trim()).filter(Boolean)
  return { popupOpen: Boolean(popup), status, focus: [el?.tagName, el?.getAttribute("role"), el?.getAttribute("aria-label") ?? el?.textContent.trim().slice(0, 60), el?.getAttribute("aria-checked") ?? el?.getAttribute("aria-expanded")].join(" ") }
})()`)

let opened
async function step(row) {
  if (row.open) {
    opened = row.open
    await open(row.open)
    await enter()
    return note({ open: row.open })
  }
  if (row.clear) return browser.evaluate("(globalThis.browser?.storage ? globalThis.browser : chrome).storage.local.clear().then(() => 1)")
  if (row.popup) {
    for (let tries = 0; tries < 4 && (await around()).popupOpen; tries++) await speech("Escape")
    const { spokenPhrase } = await nvda.capture(async () => {
      await browser.evaluate("(globalThis.browser?.action ? globalThis.browser : chrome).action.openPopup().then(() => 1)")
      await sleep(3000)
    }, { capture: true })
    return note({ popup: spokenPhrase })
  }
  // In the toolbar popup NVDA's words show where the focus is.
  if (row.until) {
    const heard = []
    for (let tries = 0; tries < 45; tries++) {
      const said = await speech("Tab")
      heard.push(said)
      // Firefox also stops on the scrolling area, where NVDA reads everything at once.
      if (said.length < 200 && said.includes(row.until)) return note({ to: row.until, said, ...(await around()) })
    }
    throw Error("Never heard " + row.until + ": " + heard.slice(-25).join(" / "))
  }
  if (row.to) {
    // Browser windows and notices can take the keys, so a missed control gets one more try on a fresh page.
    const passed = []
    for (let tries = 0; tries < 160; tries++) {
      const at = await look()
      if (at.name?.replace(/\s+/g, " ").trim() === row.to && (!row.role || at.role === row.role)) return note({ to: row.to, ...at })
      passed.push(at.name ?? at.tag)
      if (tries === 80) {
        await open(opened)
        await enter()
      }
      await nvda.press("Tab", { capture: false })
      await sleep(120)
    }
    throw Error("Never reached " + row.to + ": " + passed.slice(0, 80).join(" / "))
  }
  for (let n = 0; n < row.times; n++) {
    const said = await speech(row.key)
    note({ key: row.key, said, ...(await look()), ...(await around()) })
  }
}

try {
  if (!pages.includes("new-install")) await browser.evaluate(`(globalThis.browser?.storage ? globalThis.browser : chrome).storage.local.set(${JSON.stringify(profile)})`)
  for (const file of pages) {
    note({ page: file })
    if (scenarios[file]) {
      // A step that can't run ends its group. The next group starts from a freshly loaded page.
      let skip = false
      for (const row of scenarios[file]) {
        if (skip && !row.open) continue
        skip = false
        try {
          await step(row)
        } catch (error) {
          note({ step: row, error: String(error?.stack ?? error) })
          process.exitCode = 1
          skip = true
        }
      }
      continue
    }
    try {
      await open(file)
      await enter()
      note({ title: await browser.evaluate("document.title") })
      let missed = 0
      for (let stop = 0; stop < 150 && missed < 1; stop++) {
        const said = await speech("Tab")
        const at = await look()
        if (!at.keys.length) missed++
        note({ stop, said, ...at })
      }
      note({ read: file })
      await open(file)
      await enter()
      await speech("Control+Home")
      let last = ""
      for (let line = 0, same = 0; line < 220 && same < 3; line++) {
        const said = await speech("ArrowDown")
        same = said === last || !said ? same + 1 : 0
        last = said
        note({ line, said })
      }
    } catch (error) {
      note({ page: file, error: String(error?.stack ?? error) })
      process.exitCode = 1
    }
  }
} finally {
  await writeFile(output, log.map(entry => JSON.stringify(entry)).join("\n") + "\n")
  await nvda.stop().catch(error => console.error(error))
  await browser.close().catch(error => console.error(error))
}
process.exit()
