import { describe, expect, test } from "bun:test"
import { fetchFiles, judgeFiles, judgeNeedle, videoFile, type Files } from "../../tools/watch/files"
import { feature, needles, type Needle } from "../../tools/watch/needles"
import { exitCodes, overall, playerWall, report, text, wall, type Answer, type Check } from "../../tools/watch/outcome"

const url = "https://www.youtube.com/watch?v=jNQXAC9IVRw"
const answer = (change: Partial<Answer> = {}): Answer => ({ url, status: 200, text: "", ...change })
const check = (outcome: Check["outcome"]): Check => ({ id: "www.test", site: "YouTube", what: "A test", breaks: [feature.queue], outcome, detail: "Because" })

describe("the outcome of a watch", () => {
  test("one miss is red, whatever else happened", () => expect(overall([check("green"), check("inconclusive"), check("red")])).toBe("red"))
  test("a blocked check keeps it from being green", () => expect(overall([check("green"), check("inconclusive")])).toBe("inconclusive"))
  test("no check at all is not green", () => expect(overall([])).toBe("inconclusive"))
  test("only green checks are green", () => expect(overall([check("green"), check("green")])).toBe("green"))
  test("each outcome has its own exit code, and only green is 0", () => expect(exitCodes).toEqual({ green: 0, red: 1, inconclusive: 2 }))
  test("a miss names the feature it breaks", () => expect(text(report("static", [check("red")], []))).toContain(`Breaks: ${feature.queue}`))
})

describe("a page that says nothing about YouTube's code", () => {
  test.each([
    ["the consent page", answer({ url: "https://consent.youtube.com/m?continue=x" })],
    ["the bot check page", answer({ url: "https://www.google.com/sorry/index" })],
    ["too many requests", answer({ status: 429 })],
    ["the unusual traffic notice", answer({ text: "Our systems have detected unusual traffic from your computer network" })],
    ["a refusal", answer({ status: 403 })],
    ["an outage", answer({ status: 503 })]
  ])("%s is a wall", (_, page) => expect(wall(page)).toBeString())
  test("a normal page and a missing one are not", () => {
    expect(wall(answer())).toBeUndefined()
    expect(wall(answer({ status: 404 }))).toBeUndefined()
  })
  test("a video YouTube refuses to play is a wall, and one it plays is not", () => {
    expect(playerWall({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you're not a bot" } })).toContain("not a bot")
    expect(playerWall({ playabilityStatus: { status: "UNPLAYABLE", reason: "Video unavailable" } })).toContain("Video unavailable")
    expect(playerWall({ playabilityStatus: { status: "OK" } })).toBeUndefined()
    expect(playerWall(undefined)).toBeUndefined()
  })
})

const files = (app: Files["files"]["app"], agent: Files["agent"] = "Chrome"): Files => {
  const empty = { kind: "read", text: "" } as const
  return { agent, site: "YouTube", files: { page: empty, video: empty, player: empty, styles: empty, app } }
}
const needle: Needle = { id: "www.app.example", site: "YouTube", source: "app", name: "yt-example", pattern: /yt-example/, breaks: [feature.queue] }

describe("a needle", () => {
  const found = files({ kind: "read", text: '"yt-example"' })
  const gone = files({ kind: "read", text: '"yt-renamed"' }, "Firefox")
  const blocked = files({ kind: "blocked", why: "YouTube showed a bot check" }, "Firefox")
  test("is green when both browsers get it", () => expect(judgeNeedle(needle, [found, files({ kind: "read", text: "yt-example" }, "Firefox")]).outcome).toBe("green"))
  test("is red when one browser misses it", () => expect(judgeNeedle(needle, [found, gone])).toMatchObject({ outcome: "red", detail: "Missing for Firefox" }))
  test("is inconclusive when a file is unread", () => expect(judgeNeedle(needle, [found, blocked]).outcome).toBe("inconclusive"))
  test("is inconclusive with no file at all", () => expect(judgeNeedle(needle, []).outcome).toBe("inconclusive"))
  test("a lost file is one red check, and its needles stay unknown", () => {
    const lost = files({ kind: "lost", why: "HTTP 404" })
    expect(judgeFiles([lost], [feature.queue]).map(({ id, outcome }) => [id, outcome])).toEqual([["www.file.app.chrome", "red"]])
    expect(judgeNeedle(needle, [lost]).outcome).toBe("inconclusive")
  })
})

describe("what a watch page says about its video", () => {
  const html = (player: unknown) => `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`
  const length = needles.find(({ name }) => name === "lengthSeconds")!
  const judged = (page: string) => {
    const entry = files({ kind: "read", text: "" })
    return judgeNeedle(length, [{ ...entry, files: { ...entry.files, video: videoFile(page) } }]).outcome
  }
  test("a video YouTube plays has to name its length", () => {
    expect(judged(html({ playabilityStatus: { status: "OK" }, videoDetails: { lengthSeconds: "19" } }))).toBe("green")
    expect(judged(html({ playabilityStatus: { status: "OK" }, videoDetails: {} }))).toBe("red")
  })
  test("a video YouTube refuses to play says nothing about the length", () => expect(judged(html({ playabilityStatus: { status: "LOGIN_REQUIRED" }, videoDetails: {} }))).toBe("inconclusive"))
  test("a page without the description is a lost file", () => expect(videoFile("<html>").kind).toBe("lost"))
})

test("a bot check on the page leaves every file blocked and asks for nothing else", async () => {
  const asked: string[] = []
  const result = await fetchFiles("Chrome", "YouTube", async url => {
    asked.push(url)
    return answer({ status: 429 })
  })
  expect(asked).toHaveLength(1)
  expect(new Set(judgeFiles([result], [feature.queue]).map(({ outcome }) => outcome))).toEqual(new Set(["inconclusive"]))
})

describe("the list of needles", () => {
  test("has no id twice, and every needle names a feature", () => {
    expect(new Set(needles.map(({ id }) => id)).size).toBe(needles.length)
    expect(needles.filter(({ breaks }) => breaks.length === 0)).toEqual([])
  })
  test("holds only strings the product still uses", async () => {
    let source = ""
    for await (const path of new Bun.Glob("src/**/*.{ts,svelte}").scan(`${import.meta.dir}/../..`)) if (!path.endsWith("-test.ts")) source += await Bun.file(`${import.meta.dir}/../../${path}`).text()
    expect(needles.filter(({ name }) => !source.includes(name)).map(({ id }) => id)).toEqual([])
  })
  test("fails once its string is gone from a file that held only that string", () => {
    for (const { name, pattern } of needles) expect([name, pattern.test("")]).toEqual([name, false])
  })
})
