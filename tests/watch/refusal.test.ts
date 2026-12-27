import { expect, test } from "bun:test"
import type { Page } from "playwright"
import { refusal } from "../../tools/watch/refusal"

const page = (status: string, shown: number) =>
  ({
    url: () => "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    evaluate: async () => ({ status, reason: "Video unavailable" }),
    locator: () => ({ filter: () => ({ count: async () => shown }) })
  }) as unknown as Page

test("a refused video explains a miss about playback and about a part the page left out", async () => {
  expect(await refusal(page("UNPLAYABLE", 0), true)).toContain("Video unavailable")
  expect(await refusal(page("UNPLAYABLE", 0), "#related a")).toContain("Video unavailable")
})
test("a refused video explains no miss about a part that shows", async () => expect(await refusal(page("UNPLAYABLE", 1), "#related a")).toBeUndefined())
test("a video that plays explains nothing", async () => {
  expect(await refusal(page("OK", 0), true)).toBeUndefined()
  expect(await refusal(page("OK", 0), "#related a")).toBeUndefined()
})
