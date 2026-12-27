import { expect, test } from "bun:test"
import { agreedSeed, check, startingOwnerFixture } from "../../../tools/fixtures/starting-owner/support"
import { isAccountKey, isVideoId } from "../../shared/model"
import { createLastViews } from "../tab-view/last-view"
import { createBrowserStartingLocalFilterWriter } from "./starting-owner"

for (const blanked of [false, true])
  test(`a session change commits when the kept views are ${blanked ? "blanked before its readback" : "left alone"}`, async () => {
    const h = startingOwnerFixture(agreedSeed())
    const views = createLastViews(h.native.storage.session)
    const owner = createBrowserStartingLocalFilterWriter(h.native, h.options)
    const acct = "AAAAAAAAAAAAAAAA",
      video = "vid00000001"
    check(isAccountKey(acct) && isVideoId(video), "validated fixture identifiers")
    h.seedSession({ "view:www:": { site: "www" } })
    try {
      await owner.ready()
      const read = await owner.session.read()
      check(read.kind === "memory", "session read")
      const sets = h.counts.sessionSet
      let done = !blanked
      // The store has written its change and now reads the area back. The background blanks the kept views at that moment.
      h.hooks.sessionRead = async () => {
        if (done || h.counts.sessionSet === sets) return
        done = true
        await views.stale()
      }
      const saved = await owner.changeSession({ revision: read.revision, now: 200, edits: [{ kind: "skip", acct, video, playlists: "all" }] })
      expect(done).toBe(true)
      expect(h.session()["view:www:"]).toEqual(blanked ? null : { site: "www" })
      expect({ change: saved.kind, session: (await owner.session.read()).kind, settings: (await owner.read("settings")).kind }).toEqual({ change: "committed", session: "memory", settings: "value" })
    } finally {
      await owner.dispose()
    }
  })
