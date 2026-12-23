import { mkdir, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { chromium } from "playwright"

const extension = resolve(".output/chrome-mv3")
const output = "store/listing/previews"
const acct = "AAAAAAAAAAAAAAAA"
const label = { name: "Perchling Demo", handle: "@perchling-demo" }
const playlists = [
  { id: "PLrecipes", title: "Recipes to try", privacy: "PRIVATE", count: 12 },
  { id: "PLdone", title: "Finished", privacy: "PRIVATE", count: 36 },
  { id: "PLwork", title: "Music for work", privacy: "PRIVATE", count: 24 }
]
const list = ["Cook", "Watched", "Focus"].map((name, i) => ({
  id: "save0" + i,
  label: name,
  key: { char: String(i + 1), code: "Digit" + (i + 1), alt: true, ctrl: false, shift: false, meta: false },
  watchLaterOnEveryAccount: false
}))
const stamp = data => ({ v: 1, gen: "g", at: 1, by: "demo", data })
const profile = {
  schema: 1,
  device: { id: "demo", consent: { v: 1, at: 1 }, syncOn: false },
  lastAccount: acct,
  ["doc:setup:" + acct]: stamp({
    label,
    targets: Object.fromEntries(list.map(({ id }, index) => [id, playlists[index].id])),
    quickSave: "PLrecipes",
    musicSave: "PLwork",
    autoAdd: [
      { pl: "PLdone", takes: "videos" },
      { pl: "PLwork", takes: "videos", pct: 90 }
    ]
  }),
  ["cache:" + acct]: { listAt: Date.now(), playlists, order: {}, created: [], labelAt: Date.now() }
}
const shortcuts = { on: true, preset: true, music: false, list }
const video = {
  video: "aaaaaaaaaaa",
  title: "Piano for a rainy afternoon",
  state: { kind: "partly", added: ["PLdone"], pending: ["PLwork"], goal: 90 },
  watched: 60,
  playlists: [
    { pl: "PLdone", pct: 50, outcome: "added" },
    { pl: "PLwork", pct: 90, outcome: "waiting" }
  ],
  channel: { id: "UCaaaaaaaaaaaaaaaaaaaaaa", title: "Window Seat", handle: null }
}
const tab = { kind: "site", site: "www", tabId: 4, signedIn: true, acct }
const replies = {
  "ui.recover": { kind: "ready" },
  "ui.accountInView": { kind: "account", source: "active", tabId: 4, signedIn: true, acct },
  "ui.accountLabel": { kind: "label", acct, label },
  "ui.status": { kind: "status", paused: false, tab, health: [] },
  "ui.thisTab": { kind: "video", tabId: 4, acct, video },
  "ui.membership": { kind: "read", rows: playlists.map(row => ({ ...row, contains: row.id === "PLdone" })) },
  "ui.recentAdds": { kind: "recent", entries: [] }
}

const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  colorScheme: "light",
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
  locale: "en-US",
  viewport: { width: 1280, height: 696 }
})
try {
  context.setDefaultTimeout(5000)
  await context.route(/^https?:/, route => route.abort())
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"))
  const base = new URL(worker.url())
  await mkdir(output, { recursive: true })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", error => errors.push(error))
  await page.addInitScript(
    ({ replies, playlists }) => {
      if (location.protocol !== "chrome-extension:") return
      chrome.permissions.contains = async () => true
      chrome.runtime.sendMessage = async ({ payload, ...envelope }) => {
        let result = replies[envelope.kind]
        if (envelope.kind === "ui.playlists") {
          const { operation } = payload
          result = payload.action === "open" ? { kind: "open", operation, cached: { rows: playlists, at: Date.now() }, freshness: "fresh", refresh: null } : { kind: "released", operation }
        }
        if (!result) throw Error("Unexpected request " + envelope.kind)
        return { ...envelope, result }
      }
    },
    { replies, playlists }
  )
  const frame = await context.newPage()
  await frame.setViewportSize({ width: 1280, height: 800 })
  const lockup = (await readFile("assets/brand/lockup-on-dark-480.png")).toString("base64")
  async function show(path, settings) {
    await page.goto("about:blank")
    await worker.evaluate(records => chrome.storage.local.set(records), { ...profile, "doc:settings": stamp(settings) })
    await page.goto(new URL(path, base).href)
    await page.getByText("Perchling Demo", { exact: false }).first().waitFor()
  }
  async function shot(locator) {
    await page.mouse.move(0, 0)
    return (await locator.screenshot({ animations: "disabled" })).toString("base64")
  }
  async function compose(name, caption, ...images) {
    const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
    await frame.setContent(`<!doctype html><html lang="en"><style>
      body {margin:0; background:#f1f3f6; font-family:${font}}
      header {display:flex; align-items:center; justify-content:space-between; padding-inline:56px; block-size:100px;
        background:#262b36; color:#f1f3f6; font-size:36px; font-weight:600; letter-spacing:-.015em}
      header img {inline-size:184px}
      main {display:flex; align-items:center; justify-content:center; gap:48px; block-size:696px;
        border-block-start:4px solid; border-image:linear-gradient(120deg,#14a39a,#7b5cd6) 1}
      main img {flex:none}
      main img:not(:only-child) {border-radius:16px;box-shadow:0 6px 24px #262b361a}
    </style><header>${caption}<img src="data:image/png;base64,${lockup}"></header>
    <main>${images.map(image => `<img src="data:image/png;base64,${image}">`).join("")}</main></html>`)
    if (
      !(await frame.locator("main img").evaluateAll(images =>
        images.every(img => {
          const rect = img.getBoundingClientRect()
          return img.naturalWidth > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 104 && rect.bottom <= innerHeight
        })
      ))
    )
      throw Error("Clipped screenshot: " + name)
    await frame.screenshot({ path: `${output}/${name}.png` })
    console.log("Captured", name)
  }
  await show("options.html", { quickSave: { on: true }, queueButton: { on: true } })
  await page.getByRole("switch", { name: "Queue button on thumbnails", checked: true }).waitFor()
  await compose("05-settings", "Everything starts off.", await shot(page))

  await worker.evaluate(settings => chrome.storage.local.set(settings), { "doc:settings": stamp({ shortcuts }) })
  await page.locator("#feature-shortcuts").evaluate(card => card.scrollIntoView({ block: "start" }))
  await page.getByRole("button", { name: "Record Focus" }).click()
  await page.locator("button[data-recording]").waitFor()
  await compose("02-shortcuts", "Your keys, your labels.", await shot(page))

  await show("options.html#music", { musicActions: { on: true, preset: true, buttons: { next: true, queue: true, save: true, like: true } } })
  await page.locator("#feature-music-actions input:checked").first().waitFor()
  await compose("03-music", "Choose your YouTube Music buttons.", await shot(page))

  const settings = { autoAdd: { on: true, pct: 50 }, shortcuts, quickSave: { on: true } }
  await show("options.html#youtube", { autoAdd: settings.autoAdd })
  await page.locator("#feature-auto-add [data-autoadd-row]").first().waitFor()
  const auto = await shot(page.locator("#feature-auto-add"))
  await page.setViewportSize({ width: 360, height: 600 })
  await show("popup.html", settings)
  const popup = page.locator("[data-popup]")
  await page.getByText("Added to Finished · Music for work at 90 %").waitFor()
  const expand = page.getByRole("button", { name: "Auto-add", exact: true })
  await expand.click()
  await page.locator("[data-autoadd-row]").first().waitFor()
  await compose("04-auto-add", "Auto-add what you actually watch.", auto, await shot(popup))
  await expand.click()
  await page.getByRole("button", { name: "Details" }).click()
  const save = page.getByRole("button", { name: "Save to…" })
  await save.waitFor()
  const details = await shot(popup)
  await save.click()
  await page.getByRole("checkbox", { name: "Finished", checked: true }).waitFor()
  const visibleCheck = page.locator('[data-picker-row="PLdone"] .check')
  if (!(await visibleCheck.evaluate(el => el.getBoundingClientRect().right <= innerWidth))) throw Error("Picker check mark falls outside the popup")
  await compose("01-save", "Save to any playlist in one click.", details, await shot(popup))
  if (errors.length) throw new AggregateError(errors, "Extension page errors")
} finally {
  await context.close()
}
