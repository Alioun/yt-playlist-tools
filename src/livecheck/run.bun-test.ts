import { expect, test } from "bun:test"
import { checkMusic, musicStart } from "./music"
import { checksOf, exportHalf, tables } from "./record"
import type { CheckSite } from "./record"
import { finishCleanup, runSite } from "./run"
import type { Script } from "./site.specimens"
import { fakeSite, testAccount } from "./site.specimens"
import { checkWww, wwwStart } from "./www"

type Fake = ReturnType<typeof fakeSite>
const run = (site: CheckSite, fake: Fake) => (site === "www" ? runSite(fake.deps(), wwwStart, checkWww) : runSite(fake.deps(), musicStart, checkMusic))
const writes = ["create", "add", "remove", "addBatch", "removeBatch", "save", "unsave", "like", "library"]
const once = (kind: string, answer: ReturnType<Script>): Script => {
  let used = false
  return job => {
    if (used || job.kind !== kind) return undefined
    used = true
    return answer
  }
}

for (const site of ["www", "music"] as const) {
  test(`a full ${site} run forces every shipped route, passes every check the record needs and undoes its writes`, async () => {
    const fake = fakeSite(site)
    const { results, problem } = await run(site, fake)
    expect(problem).toBeNull()
    expect(Object.entries(results).filter(([, status]) => status !== "pass")).toEqual([])
    expect(Object.keys(results).toSorted()).toEqual(checksOf(site).toSorted())
    for (const [kind, routes] of Object.entries(tables[site])) {
      for (const route of routes) expect(fake.jobs.some(job => job.kind === kind && job.route === route.id)).toBe(true)
    }
    expect([...fake.playlists.keys()]).toEqual(["PLsomebody-elses-list"])
    expect(fake.foreignUntouched()).toBe(true)
    expect(fake.song).toEqual({ like: "INDIFFERENT", inLibrary: true })
    expect(fake.queue).toEqual([1])
    expect(new Set(fake.deletes).size).toBe(fake.deletes.length)
    expect(fake.journal).toBeNull()
  })
}

test("no video opens and nothing is written before the person confirms the account by name and handle", async () => {
  const fake = fakeSite("www")
  fake.accept = false
  const { results, problem } = await run("www", fake)
  expect(fake.confirmed).toEqual(["Synthetic tester @synthetic-tester"])
  expect(fake.visited).toEqual(["https://www.youtube.com/", "asked"])
  expect(problem).toBe("Stopped before any write.")
  expect(fake.jobs.filter(job => writes.includes(job.kind))).toEqual([])
  expect(new Set(Object.values(results))).toEqual(new Set(["not run"]))
})

test("a signed-out page is refused without asking for a confirmation", async () => {
  const fake = fakeSite("www")
  fake.account = null
  const { problem } = await run("www", fake)
  expect(problem).toContain("Nobody is signed in")
  expect(fake.confirmed).toEqual([])
  expect(fake.jobs).toEqual([])
})

test("an account switch ends the run, touches nothing in the other account, and the first account can finish the cleanup", async () => {
  const fake = fakeSite("www", job => {
    if (job.kind === "addBatch") fake.account = "SOMEBODY-ELSE||"
    return undefined
  })
  const { results, problem } = await run("www", fake)
  expect(problem).toBe("The signed-in account changed during the run.")
  expect(results.cleanup).toBe("fail")
  expect(fake.reports.at(-1)?.note).toContain("Finish cleanup")
  expect(fake.deletes).toEqual([])
  expect(fake.journal?.playlists.length).toBeGreaterThan(0)

  expect((await finishCleanup(fake.deps())).problem).toBe("This isn't the account the unfinished run used.")
  expect(fake.deletes).toEqual([])
  expect((await run("www", fake)).problem).toContain("Finish its cleanup first")

  fake.account = testAccount
  expect(await finishCleanup(fake.deps())).toEqual({ done: true, problem: null })
  expect([...fake.playlists.keys()]).toEqual(["PLsomebody-elses-list"])
  expect(fake.journal).toBeNull()
})

test("a playlist whose creation went unanswered is never created again, and cleanup finds it by its title", async () => {
  const fake = fakeSite("www", once("create", "lose"))
  const { results } = await run("www", fake)
  expect(results["www.create.signed.create"]).toBe("fail")
  const titles = fake.jobs.flatMap(({ job }) => (job.kind === "create" ? [job.title] : []))
  expect(new Set(titles).size).toBe(titles.length)
  expect(results.cleanup).toBe("pass")
  expect([...fake.playlists.keys()]).toEqual(["PLsomebody-elses-list"])
})

test("a write without an answer fails its check and isn't sent again", async () => {
  const fake = fakeSite("www", once("add", "lose"))
  const { results } = await run("www", fake)
  expect(results["www.add.command.add"]).toBe("fail")
  const videos = fake.jobs.flatMap(({ job, route }) => (job.kind === "add" && route ? [job.videoId] : []))
  expect(new Set(videos).size).toBe(videos.length)
  expect(results.cleanup).toBe("pass")
})

test("an unconfirmed deletion is sent once and reported as a failed cleanup", async () => {
  const fake = fakeSite("www")
  fake.keepDeleted = true
  const { results } = await run("www", fake)
  expect(new Set(fake.deletes).size).toBe(fake.deletes.length)
  expect(results.cleanup).toBe("fail")
  expect(fake.reports.at(-1)?.note).toContain("delete every playlist whose name starts with")
  const sent = fake.deletes.length
  expect((await finishCleanup(fake.deps())).done).toBe(false)
  expect(fake.deletes.length).toBe(sent)
})

test("a delete the account check refused never left, so cleanup sends it", async () => {
  const fake = fakeSite("www")
  fake.refuse = "deletePlaylist"
  const { results } = await run("www", fake)
  expect(results.cleanup).toBe("pass")
  expect([...fake.playlists.keys()]).toEqual(["PLsomebody-elses-list"])
  expect(new Set(fake.deletes).size).toBe(fake.deletes.length)
  expect(fake.journal).toBeNull()
})

test("a creation the account check refused leaves nothing to clean up", async () => {
  const fake = fakeSite("www")
  fake.refuse = "create"
  const { problem, results } = await run("www", fake)
  expect(problem).toBe("The signed-in account changed during the run.")
  expect(results.cleanup).not.toBe("fail")
  expect(fake.journal).toBeNull()
})

test("the account menu opens once, even when YouTube shows its button late", async () => {
  for (const site of ["www", "music"] as const) {
    const fake = fakeSite(site)
    fake.buttonLate = 4
    const { results } = await run(site, fake)
    expect(Object.entries(results).filter(([, status]) => status !== "pass")).toEqual([])
    expect(fake.presses).toBe(1)
  }
})

test("cleanup still runs when the page stops answering in the middle", async () => {
  const fake = fakeSite("www", once("removeBatch", "gone"))
  const { results, problem } = await run("www", fake)
  expect(problem).toContain("stopped answering")
  expect(results.quietness).toBe("not run")
  expect(results["made-for-kids"]).toBe("not run")
  expect(results.cleanup).toBe("pass")
  expect([...fake.playlists.keys()]).toEqual(["PLsomebody-elses-list"])
})

test("Stop ends the run at once and still cleans up", async () => {
  const fake = fakeSite("music")
  fake.stopAt = "create"
  const { results, problem } = await run("music", fake)
  expect(problem).toBe("Stopped.")
  expect(results.cleanup).toBe("pass")
  expect(results["music.save.music.save"]).toBe("not run")
  expect([...fake.playlists.keys()]).toEqual(["PLsomebody-elses-list"])
})

test("a song keeps its like when the run dies before restoring it", async () => {
  const fake = fakeSite("music", job => (job.kind === "library" ? "gone" : undefined))
  fake.song.like = "LIKE"
  fake.song.inLibrary = false
  const { results } = await run("music", fake)
  expect(results.cleanup).toBe("pass")
  expect(fake.song).toEqual({ like: "LIKE", inLibrary: false })
})

test("a YouTube toast, or Firefox's slow-page warning, fails quietness", async () => {
  expect((await run("music", fakeSite("music", once("save", "noise")))).results.quietness).toBe("fail")
  const slow = fakeSite("music")
  slow.slowed = true
  expect((await run("music", slow)).results.quietness).toBe("fail")
})

test("the playing queue passes beside videos it already held, and only when every edit really happened", async () => {
  const key = "www.playingQueue.command.playingQueue"
  const queued = ["earlier0001", "earlier0002"]
  for (const [fault, expected] of [
    [undefined, "pass"],
    ["append", "fail"],
    ["undo", "fail"],
    ["disturb", "fail"]
  ] as const) {
    const fake = Object.assign(fakeSite("www"), { queued, queueFault: fault })
    expect((await run("www", fake)).results[key]).toBe(expected)
    const removed = fake.jobs.flatMap(({ job }) => (job.kind === "playingQueue" && job.operation.kind === "undo" ? [String(job.operation.setVideoId)] : []))
    expect(removed.filter(id => id.startsWith("OLD"))).toEqual([])
  }
})

test("the playing queue is checked once more when playback withdraws Undo", async () => {
  const key = "www.playingQueue.command.playingQueue"
  for (const [stalls, expected] of [
    [{ append: 1, undo: 0 }, "pass"],
    [{ append: 0, undo: 1 }, "pass"],
    [{ append: 1, undo: 1 }, "fail"],
    [{ append: 2, undo: 0 }, "fail"]
  ] as const) {
    const fake = Object.assign(fakeSite("www"), { stalls: { ...stalls } })
    expect((await run("www", fake)).results[key]).toBe(expected)
  }
})

test("the playing queue passes when YouTube shows the playing video outside it", async () => {
  const fake = Object.assign(fakeSite("www"), { displayRow: true })
  expect((await run("www", fake)).results["www.playingQueue.command.playingQueue"]).toBe("pass")
})

test("YouTube Music's queued toasts for the song put back don't count against the next jobs", async () => {
  const fake = fakeSite("music")
  fake.toastsLast = 11_000
  expect((await run("music", fake)).results.quietness).toBe("pass")
})

test("a refusal the product doesn't recognise fails the check that needs it", async () => {
  for (const [key, videoId] of [
    ["made-for-kids", "XqZsoesa55w"],
    ["deleted-playlist", "aqz-KE-bpKQ"]
  ] as const) {
    const fake = fakeSite("www", job => (job.kind === "add" && job.videoId === videoId ? { status: "STATUS_SOMETHING_NEW" } : undefined))
    const { results } = await run("www", fake)
    expect(results[key]).toBe("fail")
    expect(fake.reports.find(row => row.key === key && row.status === "fail")?.note).toContain("STATUS_SOMETHING_NEW")
  }
})

test("YouTube's own error toast for the deleted playlist doesn't count against quietness", async () => {
  const { results } = await run(
    "www",
    fakeSite("www", job => (job.kind === "add" && job.videoId === "aqz-KE-bpKQ" ? "noise" : undefined))
  )
  expect(results["deleted-playlist"]).toBe("pass")
  expect(results.quietness).toBe("pass")
})

test("the export holds no value from the account", async () => {
  const [www, music] = [fakeSite("www"), fakeSite("music")]
  const results = { www: (await run("www", www)).results, music: (await run("music", music)).results }
  const half = exportHalf({ version: "2.0.0", commit: "a".repeat(40), browser: "chrome", browserVersion: "149.0", finished: 0, results })
  const text = JSON.stringify(half)
  expect(typeof half).toBe("object")
  for (const secret of ["Synthetic tester", testAccount, "Perchling live check", "PL", "digest", "http"]) expect(text).not.toContain(secret)
})
