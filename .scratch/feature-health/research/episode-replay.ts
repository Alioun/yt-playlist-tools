// Offline replay of two signed-out Music responses. Both renderers described the same episode.
import assert from "node:assert/strict"

import { episode, other, pageHeader, searchRow } from "../../../tools/fixtures/items-music/episode"

if (import.meta.main) {
  await import("../../../tools/fixtures/items-music/preload")
  const { musicFixture } = await import("../../../tools/fixtures/items-music/harness")
  const { rawPageHeader } = await import("../../../src/page/gateway.specimens")
  const { defineRaw } = await import("../../../src/page/live-read.specimens")
  const h = await musicFixture()
  const row = "ytmusic-responsive-list-item-renderer"
  const header = "ytmusic-responsive-header-renderer"
  async function read(label: string, tag: string, data: unknown) {
    const target = document.createElement(tag)
    defineRaw(target, "data", data)
    h.app.append(target)
    const before = h.signals.length
    const result = await h.link.run({ job: { kind: "itemInfo" } }, { target })
    target.remove()
    const signal = h.signals[before]
    if (!result.ok) {
      assert.equal(result.reason, "unavailable")
      assert.equal(signal?.site, "music")
      assert.equal(signal?.kind, "unrecognised")
      assert.equal(signal.job, "itemInfo")
      assert.equal(signal.route, "page-read.item-info")
      assert.equal(signal.watchId, "read.target.data")
      assert.equal(signal.pageType, "other")
    }
    console.log(label, result.ok ? result.data.kind : signal?.kind)
    return result.ok ? result.data : undefined
  }
  try {
    for (const result of [await read("Episode row", row, searchRow()), await read("Episode header", header, pageHeader())]) {
      assert.equal(result?.kind, "episode")
      assert.equal(result.videoId, episode)
      assert.ok(result.endpoints.next && result.endpoints.end)
    }
    // Synthetic conflicts. The row contradicts its play button. The header's commands disagree.
    assert.equal(await read("Conflicting row", row, searchRow({ declared: other })), undefined)
    assert.equal(await read("Conflicting header", header, pageHeader(other)), undefined)
    const control = await read("Row without title link", row, searchRow({ linked: false }))
    assert.equal(control?.kind, "episode")
    assert.equal(control.videoId, episode)
    assert.ok(control.endpoints.next && control.endpoints.end)
    assert.equal((await read("Album header", header, rawPageHeader()))?.kind, "album")
    assert.deepEqual(h.errors, [])
  } finally {
    h.dispose()
  }
}
