import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chromium, firefox } from "playwright"

const script = execFileSync("bun", ["build", "tools/fixtures/music-quick/search-row.ts"], { encoding: "utf8" })

async function check(page) {
  await page.setContent(`
    <style>
      ytmusic-responsive-list-item-renderer { display: flex; position: relative; align-items: center; width: 480px; height: 56px; }
      .yt-simple-endpoint { position: absolute; inset: 0; }
      span { flex: 1; }
      #card { position: relative; width: 176px; height: 176px; }
      #card > button { position: absolute; bottom: 12px; right: 12px; width: 40px; height: 40px; }
      #card > :not(a, button) { position: absolute; top: 8px; right: 4px; opacity: 0; }
      #card:hover > :not(a, button) { opacity: 1; }
    </style>
    <ytmusic-responsive-list-item-renderer>
      <a class="yt-simple-endpoint" href="#play"></a>
      <span>Fly Me To The Moon</span>
      <ytmusic-menu-renderer>⋮</ytmusic-menu-renderer>
    </ytmusic-responsive-list-item-renderer>
    <div id="card">
      <a class="yt-simple-endpoint" href="#album"></a>
      <button>Play</button>
    </div>
    <output></output>
  `)
  await page.addScriptTag({ content: script })
  const row = page.locator("ytmusic-responsive-list-item-renderer")
  const card = page.locator("#card")
  const button = (parent, name) => parent.getByRole("button", { name, exact: true })
  async function center(target) {
    const box = await target.boundingBox()
    assert.ok(box)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  async function click(target) {
    const { x, y } = await center(target)
    await page.mouse.click(x, y)
  }

  const actions = ["queue_play_next", "add_to_queue", "album", "artist"]
  for (const action of actions) await click(button(row, action))
  await click(row.locator("span"))
  assert.equal(await page.title(), "queue_play_next add_to_queue album artist play")

  const play = button(card, "Play")
  const album = button(card, "album")
  assert.ok(await album.evaluate(element => element.checkVisibility({ checkOpacity: true })))
  const lower = await center(album)
  const upper = await center(button(card, "artist"))
  assert.equal(lower.y, (await center(play)).y)
  assert.ok(upper.y < lower.y && upper.x < lower.x)
  for (const action of actions) await click(button(card, action))
  await click(play)
  // Above the third button, the short line leaves the card link exposed.
  await page.mouse.click(lower.x, upper.y)
  assert.equal(await page.title(), "queue_play_next add_to_queue album artist play queue_play_next add_to_queue album artist card-play card-link")

  for (const [label, key] of [
    ["queue_play_next", "Enter"],
    ["add_to_queue", "Space"]
  ]) {
    const before = await page.title()
    await button(card, label).focus()
    await page.keyboard.press(key)
    assert.equal(await page.title(), before + " " + label)
  }

  const action = button(row, "artist")
  await action.focus()
  assert.equal(await action.evaluate(element => element.matches(":focus")), true)
  assert.equal(await row.evaluate(element => element.matches(":focus-within")), true)
  assert.equal(await page.locator("output").textContent(), "focus")
  await page.keyboard.press("Escape")
  assert.equal(await action.count(), 0)
  assert.equal(await page.locator("output").textContent(), "blur")
  assert.equal(await row.evaluate(element => element.matches(":focus-within")), false)
}

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch()
  try {
    await check(await browser.newPage())
  } finally {
    await browser.close()
  }
}
