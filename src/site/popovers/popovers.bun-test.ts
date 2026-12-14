import { afterEach, expect, test } from "bun:test"
import { pageGlobal } from "../global"
import { announcePopovers, loadPopovers, popoversTimeoutMs } from "./loader"
import { applyPlacement, placePicker } from "./placement"
import type { Popovers } from "./types"

const viewport = { width: 1280, height: 800 }
const panel = { width: 320, height: 400 }
const fake: Popovers = { openPicker() {}, openWatchMenu() {}, isOpen: () => false, close() {} }
afterEach(() => { const global = pageGlobal(); delete global.popovers; global.popoverWaiters?.clear() })

test("from ▾ the picker opens below the split button when it fits", () => {
  expect(placePicker({ kind: "below", box: { left: 100, top: 100, width: 40, height: 36 } }, panel, viewport)).toEqual({ left: 100, top: 144, maxHeight: 560 })
})

test("above a low Save button the picker keeps its bottom edge in place as playlists load", () => {
  const box = { left: 100, top: 635, width: 40, height: 36 }
  const loading = placePicker({ kind: "below", box }, { width: 320, height: 254 }, viewport)
  expect(loading).toEqual({ left: 100, bottom: 173, maxHeight: 560 })
  expect(placePicker({ kind: "below", box }, { width: 320, height: 560 }, viewport)).toEqual(loading)
})

test("when neither side fits the picker uses the larger space, even under 120px", () => {
  const short = { width: 1280, height: 240 }
  const box = { left: 100, top: 125, width: 40, height: 36 }
  expect(placePicker({ kind: "below", box }, panel, short)).toEqual({ left: 100, bottom: 123, maxHeight: 109 })
  expect(placePicker({ kind: "below", box: { ...box, top: 80 } }, panel, short)).toEqual({ left: 100, top: 124, maxHeight: 108 })
})

test("a flipped popover releases the initial top offset so it can grow upward", () => {
  const host = document.createElement("div"), frame = document.createElement("div")
  host.style.top = "0px"
  applyPlacement(host, frame, { left: 100, bottom: 173, maxHeight: 560 })
  expect(host.style.top).toBe("auto")
  expect(host.style.bottom).toBe("173px")
  expect(frame.style.maxHeight).toBe("560px")
})

test("from the picker key it opens beside the card, on its left when the right has no room, and never off screen", () => {
  expect(placePicker({ kind: "beside", box: { left: 100, top: 50, width: 300, height: 170 } }, panel, viewport).left).toBe(408)
  expect(placePicker({ kind: "beside", box: { left: 900, top: 50, width: 300, height: 170 } }, panel, viewport).left).toBe(572)
  const corner = placePicker({ kind: "beside", box: { left: -50, top: 780, width: 20, height: 20 } }, panel, viewport)
  expect(corner.left).toBeGreaterThanOrEqual(8)
  expect("top" in corner && corner.top + Math.min(panel.height, corner.maxHeight) <= viewport.height).toBe(true)
})

test("over the player it opens at the player's top centre, and with no anchor at the window's top centre", () => {
  expect(placePicker({ kind: "player", box: { left: 0, top: 56, width: 1280, height: 720 } }, panel, viewport)).toEqual({ left: 480, top: 64, maxHeight: 560 })
  expect(placePicker({ kind: "window" }, panel, viewport)).toEqual({ left: 480, top: 8, maxHeight: 560 })
})

test("an open waits for popovers.js to announce itself, and gives up after 5 s", async () => {
  let expire = () => {}
  let needed = 0
  const pending = loadPopovers(async () => { needed++; return true }, (ms, done) => { expect(ms).toBe(popoversTimeoutMs); expire = done; return () => {} })
  announcePopovers(fake)
  expect(await pending).toBe(fake)
  expect(needed).toBe(1)
  expect(await loadPopovers(async () => { needed++; return true }, () => () => {})).toBe(fake)
  expect(needed).toBe(1)
  delete pageGlobal().popovers
  const late = loadPopovers(async () => true, (_ms, done) => { expire = done; return () => {} })
  expire()
  expect(await late).toBeNull()
})

test("a refused injection fails at once instead of waiting out the timeout", async () => {
  expect(await loadPopovers(async () => false, () => () => {})).toBeNull()
})
