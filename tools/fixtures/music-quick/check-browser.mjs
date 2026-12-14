import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { chromium } from "playwright"

const script = execFileSync("bun", ["build", "tools/fixtures/music-quick/search-row.ts"], { encoding: "utf8" })
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent(`
    <style>
      ytmusic-responsive-list-item-renderer { display: flex; position: relative; align-items: center; width: 480px; height: 56px; }
      .yt-simple-endpoint { position: absolute; inset: 0; }
      span { flex: 1; }
    </style>
    <ytmusic-responsive-list-item-renderer>
      <a class="yt-simple-endpoint" href="#play"></a>
      <span>Fly Me To The Moon</span>
      <ytmusic-menu-renderer>⋮</ytmusic-menu-renderer>
    </ytmusic-responsive-list-item-renderer>
  `)
  await page.addScriptTag({ content: script })
  for (const target of ["queue_play_next", "add_to_queue", "album", "artist", "play"]) {
    const box = await (target === "play" ? page.locator("span") : page.getByRole("button", { name: target })).boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  assert.equal(await page.title(), "queue_play_next add_to_queue album artist play")
} finally {
  await browser.close()
}
