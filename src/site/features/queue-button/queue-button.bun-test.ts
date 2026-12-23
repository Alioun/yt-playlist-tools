import { queueMenu } from "../../popovers/watch-menu"
import { playingActions } from "./playing"
import { englishI18n } from "../../../../tools/fixtures/localization/scripted"
import { afterEach, expect, spyOn, test } from "bun:test"
import { card, entryA, listId, queueFixture, queueView, recycle, settle, videoA, videoB, type QueueFixture } from "../../../../tools/fixtures/site-queue-button/harness"
import { video as skippedVideo } from "../../../../tools/fixtures/tab-view/cases"
import { press } from "../../../../tools/fixtures/site-toaster/harness"

const fixtures: QueueFixture[] = []
afterEach(() => { for (const fixture of fixtures.splice(0)) fixture.dispose() })
async function setup(options: Parameters<typeof queueFixture>[0] = {}) {
  const fixture = await queueFixture(options)
  fixtures.push(fixture)
  return fixture
}
function layout(element: HTMLElement, box: { top: number; left: number; width: number; height: number }) {
  for (const [name, value] of [["offsetTop", box.top], ["offsetLeft", box.left], ["offsetHeight", box.height], ["offsetWidth", box.width]] as const) {
    Object.defineProperty(element, name, { configurable: true, value })
  }
  Object.defineProperty(element, "getBoundingClientRect", { configurable: true, value: () => ({ x: box.left, y: box.top, left: box.left, top: box.top, width: box.width, height: box.height, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => box }) })
}
const confirmed = (undo = true) => async () => ({ ok: true, data: { confirmed: true, quiet: true, ...(undo ? { undo: { listId, setVideoId: entryA } } : {}) }, route: "fixture-route" })
const label = (f: QueueFixture) => f.button()?.getAttribute("aria-label") ?? null
async function click(f: QueueFixture) { f.button()?.click(); await settle() }

test("construction is inert and only an enabled feature owns one overlay host", async () => {
  const listen = spyOn(document, "addEventListener")
  try {
    const f = await setup({ view: queueView({ on: false }) })
    expect(f.scopes).toHaveLength(0)
    expect(listen.mock.calls.some(call => call[0] === "pointerover")).toBe(false)
    const first = card()
    f.hover(first.thumbnail, [first.element])
    expect(f.hostCount()).toBe(0)
    await f.publish(queueView())
    expect(f.scopes).toHaveLength(1)
    f.hover(first.thumbnail, [first.element])
    expect(f.hostCount()).toBe(1)
    expect(f.overlayHost()?.previousElementSibling).toBe(first.thumbnail)
    const second = card(videoB, "Second video")
    f.hover(second.thumbnail, [second.element])
    expect(f.hostCount()).toBe(1)
    expect(f.overlayHost()?.previousElementSibling).toBe(second.thumbnail)
    await f.publish(queueView({ on: false }))
    expect(f.hostCount()).toBe(0)
    expect(f.scopes[0]?.disposed).toBe(true)
    expect(f.scopes[0]?.resourceCount).toBe(0)
    await f.publish(queueView())
    expect(f.scopes).toHaveLength(2)
    f.hover(first.thumbnail, [first.element])
    expect(label(f)).toBe("Add to queue")
  } finally { listen.mockRestore() }
})

test("the button sits in the chosen corner and moves when the setting changes", async () => {
  const f = await setup({ view: queueView({ corner: "top-right" }) })
  const first = card()
  layout(first.thumbnail, { top: 20, left: 30, width: 320, height: 180 })
  f.hover(first.thumbnail, [first.element])
  const host = f.overlayHost()
  const cornerOfButton = () => f.button()?.closest("[data-corner]")?.getAttribute("data-corner")
  expect(host instanceof HTMLElement ? [host.style.width, host.style.height] : null).toEqual(["312px", "172px"])
  expect(cornerOfButton()).toBe("top-right")
  await f.publish(queueView({ corner: "bottom-left" }))
  expect(cornerOfButton()).toBe("bottom-left")
})

test("placement sits 4 px into the thumbnail and stacks in a row under 100 px", async () => {
  const f = await setup()
  const tall = card()
  layout(tall.thumbnail, { top: 20, left: 30, width: 320, height: 180 })
  f.hover(tall.thumbnail, [tall.element])
  const host = f.overlayHost()
  expect(host instanceof HTMLElement ? [host.style.top, host.style.left, host.hasAttribute("data-row")] : null).toEqual(["24px", "34px", false])
  const panel = card(videoB, "Panel row", "ytd-playlist-panel-video-renderer")
  layout(panel.thumbnail, { top: 0, left: 0, width: 100, height: 56 })
  f.hover(panel.thumbnail, [panel.element])
  expect(f.overlayHost()?.hasAttribute("data-row")).toBe(true)
})

test("signed out with absent account keys still adds with no account field and ignores filters and skips", async () => {
  const f = await setup({ view: queueView({ signedIn: false }), signedInPage: false })
  f.respond(confirmed())
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  expect(f.runs("queueAdd")).toHaveLength(1)
  expect(f.runs("queueAdd")[0]?.context?.target).toBe(target.element)
  expect(f.page.messages("run").map(message => JSON.stringify(message)).some(text => text.includes("acct"))).toBe(false)
  expect(label(f)).toBe("Added to queue")
})

test("a signed-in view's channel filters and session skips do not gate the queue", async () => {
  const f = await setup({ view: queueView() })
  f.respond(confirmed())
  const skipped = card(skippedVideo, "Skipped and filtered")
  f.hover(skipped.thumbnail, [skipped.element])
  await click(f)
  expect(f.runs("queueAdd")).toHaveLength(1)
  expect(f.runs("membership")).toHaveLength(0)
  expect(f.runs("add")).toHaveLength(0)
})

test("busy ignores repeated clicks and key repeat, and Added ignores another click", async () => {
  const f = await setup()
  const answer = f.deferred<unknown>()
  f.respond(() => answer.promise)
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  expect(label(f)).toBe("Adding…")
  await click(f)
  await click(f)
  expect(f.runs("queueAdd")).toHaveLength(1)
  answer.resolve({ ok: true, data: { confirmed: true, quiet: true }, route: f.route })
  await settle()
  expect(label(f)).toBe("Added to queue")
  await click(f)
  expect(f.runs("queueAdd")).toHaveLength(1)
})

test("only a confirmed answer renders Added; a page answer without confirmation is sent-unconfirmed and resends only on click", async () => {
  const f = await setup({ view: queueView({ feedback: false }) })
  f.respond(async () => ({ ok: true, data: { confirmed: false, quiet: true }, route: f.route }))
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  expect(label(f)).toBe("Sent, not confirmed. Click to send again")
  expect(f.toast()?.content.text).toBe("Couldn't confirm “First video” was added to the queue. Check the miniplayer.")
  f.timers.advance(10_000)
  expect(f.runs("queueAdd")).toHaveLength(1)
  f.respond(confirmed())
  await click(f)
  expect(f.runs("queueAdd")).toHaveLength(2)
  expect(label(f)).toBe("Added to queue")
  expect(f.toast()).toBeNull()
})

test("a PageLink deadline is unconfirmed, not failure or success", async () => {
  const f = await setup()
  f.respond(() => new Promise(() => {}))
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  f.page.clock.advance(10_000)
  await settle()
  expect(label(f)).toBe("Sent, not confirmed. Click to send again")
})

test("failure shows with feedback off for 1.5 s, then idle, and never resends", async () => {
  const f = await setup({ view: queueView({ feedback: false }) })
  f.respond(async () => ({ ok: false, reason: "unavailable" }))
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  expect(label(f)).toBe("Couldn't add")
  expect(f.toast()?.content.text).toBe("Couldn't add “First video” to the queue. Try YouTube's ⋮ menu.")
  expect(f.toast()?.content.tone).toBe("failure")
  await click(f)
  f.timers.advance(1_499)
  expect(label(f)).toBe("Couldn't add")
  f.timers.advance(1)
  expect(label(f)).toBe("Add to queue")
  f.timers.advance(10_000)
  expect(f.runs("queueAdd")).toHaveLength(1)
})

test("a noisy confirmed add stands without our toast and is not resent", async () => {
  const f = await setup()
  f.respond(async () => ({ ok: true, data: { confirmed: true, quiet: false, undo: { listId, setVideoId: entryA } }, route: f.route }))
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  expect(label(f)).toBe("Added to queue")
  expect(f.toast()).toBeNull()
  f.timers.advance(10_000)
  expect(f.runs("queueAdd")).toHaveLength(1)
})

test("confirmed quiet success offers Undo for exactly the captured entry; success closes and returns the item to idle", async () => {
  const f = await setup()
  f.respond(confirmed())
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  const toast = f.toast()
  expect(toast?.content.text).toBe("Added “First video” to the queue")
  expect(toast?.content.action?.label).toBe("Undo")
  f.respond(async job => job.kind === "queueUndo" ? { ok: true, data: null, route: f.route } : { ok: false, reason: "failed" })
  await toast?.act()
  await settle()
  expect(f.runs("queueUndo").map(call => call.job)).toEqual([{ kind: "queueUndo", listId, setVideoId: entryA }])
  expect(f.toast()).toBeNull()
  expect(label(f)).toBe("Add to queue")
})

test("Undo failure reads Couldn't undo and the item stays Added", async () => {
  const f = await setup()
  f.respond(confirmed())
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  f.respond(async () => ({ ok: false, reason: "failed" }))
  await f.toast()?.act()
  await settle()
  expect(f.toast()?.content.text).toBe("Couldn't undo.")
  expect(label(f)).toBe("Added to queue")
})

test("the undo key reaches the same exact-entry Undo", async () => {
  const f = await setup()
  f.respond(confirmed())
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  f.present()
  f.respond(async () => ({ ok: true, data: null, route: f.route }))
  press()
  await settle()
  expect(f.runs("queueUndo").map(call => call.job)).toEqual([{ kind: "queueUndo", listId, setVideoId: entryA }])
})

test("confirmation without an entry identity offers no Undo", async () => {
  const f = await setup()
  f.respond(confirmed(false))
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  expect(f.toast()?.content.text).toBe("Added “First video” to the queue")
  expect(f.toast()?.content.action).toBeNull()
})

for (const [outcome, answer, expected] of [
  ["added", confirmed(), "Added this video to the queue"],
  ["unconfirmed", async () => ({ ok: true, data: { confirmed: false, quiet: true }, route: "fixture-route" }), "Couldn't confirm this video was added to the queue. Check the miniplayer."],
  ["failed", async () => ({ ok: false, reason: "failed" }), "Couldn't add this video to the queue. Try YouTube's ⋮ menu."]
] as const) {
  test(`a card without a readable title gets the untitled ${outcome} toast`, async () => {
    const f = await setup()
    f.respond(answer)
    const target = card(videoA, "")
    f.hover(target.thumbnail, [target.element])
    await click(f)
    expect(f.toast()?.content.text).toBe(expected)
  })
}

test("every card for the same video shows Added once one of them is added", async () => {
  const f = await setup()
  f.respond(confirmed())
  const first = card()
  const duplicate = card(videoA, "First video")
  const other = card(videoB, "Second video")
  f.hover(first.thumbnail, [first.element])
  await click(f)
  f.hover(duplicate.thumbnail, [duplicate.element])
  expect(label(f)).toBe("Added to queue")
  await click(f)
  expect(f.runs("queueAdd")).toHaveLength(1)
  f.hover(other.thumbnail, [other.element])
  expect(label(f)).toBe("Add to queue")
  f.hover(first.thumbnail, [first.element])
  expect(label(f)).toBe("Added to queue")
})

test("state belongs to the video: duplicates share Added and a recycled renderer shows its new item", async () => {
  const f = await setup()
  const answer = f.deferred<unknown>()
  f.respond(() => answer.promise)
  const first = card()
  const duplicate = card(videoA, "First video")
  f.hover(first.thumbnail, [first.element])
  await click(f)
  recycle(first, videoB, "Second video")
  answer.resolve({ ok: true, data: { confirmed: true, quiet: true }, route: f.route })
  await settle()
  f.hover(first.thumbnail, [first.element])
  expect(label(f)).toBe("Add to queue")
  f.hover(duplicate.thumbnail, [duplicate.element])
  expect(label(f)).toBe("Added to queue")
  expect(f.toast()?.content.text).toBe("Added “First video” to the queue")
})

test("navigation during the awaited add resets the page view without reviving the old state", async () => {
  const f = await setup()
  const answer = f.deferred<unknown>()
  f.respond(() => answer.promise)
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  f.navigate()
  answer.resolve({ ok: true, data: { confirmed: true, quiet: true }, route: f.route })
  await settle()
  f.hover(target.thumbnail, [target.element])
  expect(label(f)).toBe("Add to queue")
})

test("the player changing on the same page, as the miniplayer does after a first add, keeps the add's state", async () => {
  const f = await setup()
  const answer = f.deferred<unknown>()
  f.respond(() => answer.promise)
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  f.playerChanged()
  expect(label(f)).toBe("Adding…")
  answer.resolve({ ok: true, data: { confirmed: true, quiet: true }, route: f.route })
  await settle()
  expect(label(f)).toBe("Added to queue")
  f.playerChanged()
  expect(label(f)).toBe("Added to queue")
  f.navigate()
  f.hover(target.thumbnail, [target.element])
  expect(label(f)).toBe("Add to queue")
})

test("turning the feature off during an awaited add leaves no host, toast or revived state", async () => {
  const f = await setup()
  const answer = f.deferred<unknown>()
  f.respond(() => answer.promise)
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await click(f)
  await f.publish(queueView({ on: false }))
  answer.resolve({ ok: true, data: { confirmed: true, quiet: true }, route: f.route })
  await settle()
  expect(f.hostCount()).toBe(0)
  expect(f.toast()).toBeNull()
})

test("fullscreen conceals the overlay and a hidden tab defers the failure toast", async () => {
  const f = await setup()
  f.respond(async () => ({ ok: false, reason: "failed" }))
  const target = card()
  f.hover(target.thumbnail, [target.element])
  f.fullscreen(document.body)
  expect(f.button()).toBeNull()
  f.fullscreen(null)
  f.hover(target.thumbnail, [target.element])
  f.hidden(true)
  await click(f)
  expect(f.toast()).toBeNull()
  f.hidden(false)
  expect(f.toast()?.content.text).toBe("Couldn't add “First video” to the queue. Try YouTube's ⋮ menu.")
})

test("keyboard-visible thumbnail focus shows the overlay without moving focus", async () => {
  const f = await setup()
  const target = card()
  const visible = f.focus(target.thumbnail)
  try {
    target.thumbnail.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }))
    expect(f.button()).not.toBeNull()
    expect(document.activeElement).toBe(target.thumbnail)
  } finally { visible.restore() }
})

for (const deadline of [150, 900] as const) {
  test(`YouTube's own hover Add to queue suppresses our slot at the ${deadline} ms recheck`, async () => {
    const f = await setup()
    const target = card()
    f.hover(target.thumbnail, [target.element])
    expect(f.button()).not.toBeNull()
    f.timers.advance(deadline === 150 ? 100 : 500)
    const native = document.createElement("button")
    native.setAttribute("aria-label", "Add to queue")
    target.thumbnail.append(native)
    expect(f.button()).not.toBeNull()
    f.timers.advance(deadline === 150 ? 50 : 400)
    expect(f.button()).toBeNull()
    expect(native.isConnected).toBe(true)
  })
}

test("a native queue control that appears during an add keeps Perchling's feedback visible", async () => {
  const f = await setup()
  const target = card()
  const answer = f.deferred<unknown>()
  f.respond(() => answer.promise)
  f.hover(target.thumbnail, [target.element])
  await click(f)

  const native = document.createElement("button")
  native.setAttribute("aria-label", "Add to queue")
  target.thumbnail.append(native)
  await settle()
  expect(label(f)).toBe("Adding…")

  answer.resolve({ ok: true, data: { confirmed: true, quiet: true }, route: f.route })
  await settle()
  expect(label(f)).toBe("Added to queue")
  f.hover(document.body)
  f.hover(target.thumbnail, [target.element])
  expect(label(f)).toBe("Added to queue")
  expect(f.button()?.getAttribute("aria-disabled")).toBe("true")
  expect(native.isConnected).toBe(true)
})

test("moving to another card cancels the obsolete rechecks", async () => {
  const f = await setup()
  const first = card()
  const second = card(videoB, "Second video")
  f.hover(first.thumbnail, [first.element])
  f.hover(second.thumbnail, [second.element])
  const native = document.createElement("button")
  native.setAttribute("aria-label", "Add to queue")
  first.thumbnail.append(native)
  f.timers.advance(900)
  expect(f.overlayHost()?.previousElementSibling).toBe(second.thumbnail)
  expect(f.button()).not.toBeNull()
})

test("a card change mid-press keeps the pressed glyph, so the browser still delivers the click", async () => {
  const f = await setup()
  const target = card()
  f.hover(target.thumbnail, [target.element])
  await settle()
  const pressed = f.button()?.firstElementChild
  expect(pressed).toBeTruthy()
  target.thumbnail.setAttribute("title", "hover preview")
  await settle()
  expect(f.button()?.firstElementChild).toBe(pressed)
})

test("a native queue control added after all hover rechecks hides our button until removed", async () => {
  const f = await setup()
  const target = card()
  f.hover(target.thumbnail, [target.element])
  f.timers.advance(1_500)
  const native = document.createElement("button")
  native.setAttribute("aria-label", "Add to queue")
  target.thumbnail.append(native)
  await settle()
  expect(f.button()).toBeNull()
  native.remove()
  await settle()
  expect(f.button()).not.toBeNull()
})

test("a native queue title changed after all hover rechecks hides our button until cleared", async () => {
  const f = await setup()
  const target = card()
  const native = document.createElement("button")
  target.thumbnail.append(native)
  f.hover(target.thumbnail, [target.element])
  f.timers.advance(1_500)
  await settle()
  expect(f.button()).not.toBeNull()
  native.title = "Add to queue"
  await settle()
  expect(f.button()).toBeNull()
  native.removeAttribute("title")
  await settle()
  expect(f.button()).not.toBeNull()
})

for (const modern of [false, true]) {
  test(`localized ${modern ? "view-model" : "renderer"} thumbnail controls keep YouTube's native queue button`, async () => {
    const f = await setup()
    const target = card()
    const controls = document.createElement(modern ? "yt-thumbnail-hover-overlay-toggle-actions-view-model" : "div")
    for (const label of ["Später ansehen", "In die Warteschlange"]) {
      const button = document.createElement(modern ? "button" : "ytd-thumbnail-overlay-toggle-button-renderer")
      button.setAttribute("aria-label", label)
      controls.append(button)
    }
    target.thumbnail.append(controls)
    f.hover(target.thumbnail, [target.element])
    expect(f.button()).toBeNull()
    expect(controls.children).toHaveLength(2)
  })
}

test("a watch-later control alone still leaves our queue button available", async () => {
  const f = await setup()
  const target = card()
  const native = document.createElement("ytd-thumbnail-overlay-toggle-button-renderer")
  native.setAttribute("aria-label", "Watch later")
  target.thumbnail.append(native)
  f.hover(target.thumbnail, [target.element])
  expect(f.button()).not.toBeNull()
})

test("search's inline preview takes the host while it covers the card", async () => {
  const f = await setup()
  const app = document.createElement("ytd-app")
  const slot = document.createElement("div"); slot.id = "video-preview"
  const preview = document.createElement("ytd-video-preview")
  slot.append(preview); app.append(slot); document.body.append(app)
  const target = card()
  layout(target.thumbnail, { top: 100, left: 100, width: 320, height: 180 })
  layout(preview, { top: 90, left: 90, width: 360, height: 220 })
  f.hover(preview, [target.thumbnail, target.element])
  expect(f.overlayHost()?.parentElement).toBe(preview)
  preview.hidden = true
  await settle()
  f.timers.advance(150)
  expect(f.overlayHost()?.previousElementSibling).toBe(target.thumbnail)
})

test("not working draws nothing and asks for the notice once at the first card hover", async () => {
  const f = await setup({ view: queueView({ state: "not-working" }) })
  const target = card()
  f.hover(target.thumbnail, [target.element])
  f.hover(target.thumbnail, [target.element])
  expect(f.hostCount()).toBe(0)
  expect(f.button()).toBeNull()
  expect(f.notices).toEqual(["queue-button"])
})

for (const family of ["ytm-shorts-lockup-view-model", "ytd-ad-slot-renderer", "ytd-playlist-renderer", "ytd-channel-renderer"]) {
  test(`${family} gets no queue button`, async () => {
    const f = await setup()
    const target = card(videoA, "Unsupported", family)
    f.hover(target.thumbnail, [target.element])
    expect(f.button()).toBeNull()
  })
}

test("the tooltip appears after 0.5 s to the right and the host stops page clicks only on itself", async () => {
  const f = await setup()
  const target = card()
  let pageClicks = 0
  target.element.addEventListener("click", () => { pageClicks++ })
  f.hover(target.thumbnail, [target.element])
  const tip = f.overlayHost()?.shadowRoot?.querySelector(".tip")
  f.button()?.dispatchEvent(new PointerEvent("pointerenter"))
  f.timers.advance(499)
  expect(tip instanceof HTMLElement && tip.hidden).toBe(true)
  f.timers.advance(1)
  expect(tip?.textContent).toBe("Add to queue")
  f.respond(async () => ({ ok: false, reason: "failed" }))
  await click(f)
  target.details.click()
  expect(pageClicks).toBe(1)
})

test("host disposal releases every listener, deadline and host", async () => {
  const f = await setup()
  const target = card()
  f.hover(target.thumbnail, [target.element])
  f.host.dispose()
  expect(f.hostCount()).toBe(0)
  expect(f.scopes.every(scope => scope.disposed && scope.resourceCount === 0)).toBe(true)
  expect(f.timers.count).toBe(0)
})

/** YouTube's suggestion grid at a video's end, beside its queue panel. */
function endScreen(queue = true) {
  const player = document.createElement("div")
  player.id = "movie_player"
  player.innerHTML = `<div class="ytp-fullscreen-grid-stills-container"><a class="ytp-modern-videowall-still" href="https://www.youtube.com/watch?v=${videoB}" data-is-list="false" data-is-mix="false"><span class="ytp-modern-videowall-still-info-title">End card video</span></a></div>`
  const panel = document.createElement("ytd-playlist-panel-renderer")
  panel.setAttribute("playlist-type", queue ? "TLPQ" : "PLsynthetic")
  document.body.append(player, panel)
  const link = player.querySelector("a")
  if (!link) throw new Error("Missing end card")
  let youtube = 0
  link.addEventListener("click", event => { youtube++; event.preventDefault() })
  return { link, youtube: () => youtube, remove: () => { player.remove(); panel.remove() } }
}
function clickCard(link: Element, init: MouseEventInit = {}, trusted = true) {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init })
  if (trusted) Object.defineProperty(event, "isTrusted", { value: true })
  link.dispatchEvent(event)
  return event
}

test("a click on an end card while the queue plays puts that video next, and YouTube never sees the click", async () => {
  const f = await setup()
  const screen = endScreen()
  try {
    f.respond(async () => ({ ok: true, data: { played: true }, route: f.route }))
    const event = clickCard(screen.link)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(screen.youtube()).toBe(0)
    expect(f.runs("queuePlayNext").map(run => JSON.stringify(run.job))).toEqual([JSON.stringify({ kind: "queuePlayNext", videoId: videoB })])
    expect(f.toast()).toBeNull()
  } finally { screen.remove() }
})

test("a double-click on an end card plays it next once, and YouTube never sees either click", async () => {
  const f = await setup()
  const screen = endScreen()
  try {
    const first = f.deferred<unknown>()
    // The page answers a second play-next of a video already queued with unavailable.
    let started = 0
    f.respond(() => ++started === 1 ? first.promise : Promise.resolve({ ok: false, reason: "unavailable" }))
    const clicks = [clickCard(screen.link), clickCard(screen.link, { detail: 2 })]
    await settle()
    first.resolve({ ok: true, data: { played: true }, route: f.route })
    await settle()
    expect(clicks.map(event => event.defaultPrevented)).toEqual([true, true])
    expect(screen.youtube()).toBe(0)
    expect(f.runs("queuePlayNext")).toHaveLength(1)
    clickCard(screen.link)
    await settle()
    expect(f.runs("queuePlayNext")).toHaveLength(2)
  } finally { screen.remove() }
})

test("YouTube keeps an end-card click without a queue, with a modifier, from a script, or while the feature is off", async () => {
  const f = await setup()
  const plain = endScreen(false)
  try {
    clickCard(plain.link)
    expect(plain.youtube()).toBe(1)
  } finally { plain.remove() }
  const screen = endScreen()
  try {
    clickCard(screen.link, { ctrlKey: true })
    clickCard(screen.link, {}, false)
    await f.publish(queueView({ on: false }))
    clickCard(screen.link)
    await settle()
    expect(screen.youtube()).toBe(3)
    expect(f.runs("queuePlayNext")).toHaveLength(0)
  } finally { screen.remove() }
})

test("an end-card click the page could not start goes back to YouTube, and a refused one says so", async () => {
  const f = await setup()
  const screen = endScreen()
  try {
    f.respond(async () => ({ ok: false, reason: "unavailable" }))
    clickCard(screen.link)
    await settle()
    expect(screen.youtube()).toBe(1)
    expect(f.runs("queuePlayNext")).toHaveLength(1)
    f.respond(async () => ({ ok: false, reason: "failed" }))
    clickCard(screen.link)
    await settle()
    expect(screen.youtube()).toBe(1)
    expect(f.toast()?.content.text).toBe("Couldn't add “End card video” to the queue. Try YouTube's ⋮ menu.")
  } finally { screen.remove() }
})

test("an end card shows the button while the queue plays, and the button adds that video without playing it", async () => {
  const f = await setup()
  const screen = endScreen()
  try {
    f.hover(screen.link)
    expect(f.overlayHost()?.previousElementSibling).toBe(screen.link)
    expect(label(f)).toBe("Add to queue")
    const button = f.button()
    if (!button) throw new Error("Missing button")
    f.hover(button)
    expect(f.button()).toBe(button)
    f.respond(confirmed())
    await click(f)
    expect(f.runs("queueAdd").map(run => JSON.stringify(run.job))).toEqual([JSON.stringify({ kind: "queueAdd", videoId: videoB })])
    expect(f.runs("queuePlayNext")).toHaveLength(0)
    expect(screen.youtube()).toBe(0)
    expect(label(f)).toBe("Added to queue")
    expect(f.toast()?.content.text).toBe("Added “End card video” to the queue")
  } finally { screen.remove() }
  const plain = endScreen(false)
  try {
    f.hover(plain.link)
    expect(f.button()).toBeNull()
  } finally { plain.remove() }
})

test("a row in YouTube's queue panel gets no button, and a playlist panel's row keeps it", async () => {
  const f = await setup()
  for (const [type, shown] of [["TLPQ", false], ["PLsynthetic", true]] as const) {
    const panel = document.createElement("ytd-playlist-panel-renderer")
    panel.setAttribute("playlist-type", type)
    document.body.append(panel)
    try {
      const row = card(videoB, "Panel row", "ytd-playlist-panel-video-renderer")
      panel.append(row.element)
      f.hover(row.thumbnail, [row.element])
      expect(f.button() !== null).toBe(shown)
    } finally { panel.remove() }
  }
})

test("the playing queue stays beside the native control, combines presses and stops on a recycled card", async () => {
  const requests: string[] = []
  const menus: import("../../popovers/watch-menu").WatchMenuRequest[] = []
  const sources = new Map<string, () => boolean>()
  const f: QueueFixture = await setup({ view: queueView({ corner: "top-right" }), playing: {
    actions: playingActions,
    i18n: englishI18n(),
    client: {
      localAdd(videoId, target) { return f.page.link.run({ job: { kind: "queueAdd", videoId } }, { target }) },
      source(token, valid) { sources.set(token, valid); return () => { sources.delete(token) } },
      async request({ action }) {
        requests.push(String(action))
        return { kind: "confirm", risk: "duplicate" }
      }
    },
    async popovers() {
      return { openWatchMenu(request) { menus.push("queue" in request ? queueMenu(request, englishI18n()) : request) }, isOpen: () => true, close() {}, openPicker() {} }
    }
  } })
  const target = card()
  const native = document.createElement("button")
  native.setAttribute("aria-label", "Add to queue")
  target.thumbnail.append(native)
  f.hover(target.thumbnail, [target.element])
  expect(label(f)).toBe("Add to playing queue")
  expect(f.button()?.closest("[data-corner]")?.getAttribute("data-corner")).toBe("top-left")
  expect(native.isConnected).toBe(true)
  await click(f)
  await click(f)
  expect(requests).toEqual(["start"])
  expect(menus[0]?.status).toBe("Already in queue")
  expect([...sources.values()].map(valid => valid())).toEqual([true])
  recycle(target, videoB, "Second video")
  expect([...sources.values()].map(valid => valid())).toEqual([false])
  menus[0]?.queueRows?.choices[0]?.select()
  await settle()
  expect(requests).toEqual(["start", "cancel"])
  expect(sources.size).toBe(0)
  expect(f.runs("queueAdd")).toHaveLength(0)
  f.hover(target.thumbnail, [target.element])
  f.respond(confirmed())
  f.button()?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
  await settle()
  const local = menus[1]?.queueRows?.choices[1]
  expect(local?.label).toBe("Add to queue in this tab")
  local?.select()
  await settle()
  expect(f.runs("queueAdd")[0]?.context?.target).toBe(target.element)
  expect(label(f)).toBe("Add to playing queue")
})
