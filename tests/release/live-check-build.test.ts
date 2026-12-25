import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import type { Entrypoint, Wxt } from "wxt"
import { jobSite } from "../../build/extension-pages"
import { keepLiveCheckApart, liveCheckManifest } from "../../build/livecheck"
import { validateRecord } from "../../scripts/check-live-record"
import { checkArchive } from "../../scripts/check-zip"
import { mergeHalves } from "../../scripts/merge-live-record"
import { checksOf, exportHalf } from "../../src/livecheck/record"
import type { CheckSite } from "../../src/livecheck/record"

const now = Date.parse("2026-12-22T13:00:00Z")
const passing = (site: CheckSite) => Object.fromEntries(checksOf(site).map(key => [key, "pass" as const]))
const half = (browser: "chrome" | "firefox", change: Partial<Parameters<typeof exportHalf>[0]> = {}) =>
  exportHalf({ version: "2.0.0", commit: "1".repeat(40), browser, browserVersion: "149.0.0.0", finished: now, results: { www: passing("www"), music: passing("music") }, ...change })

test("the live check builds in its own mode alone, and that mode builds nothing else", async () => {
  const build = async (mode: string) => {
    const entrypoints = ["background", "popup", "livecheck", "livecheck-agent", "page-www"].map(name => ({ name })) as Entrypoint[]
    await keepLiveCheckApart({ config: { mode } } as Wxt, entrypoints)
    return entrypoints.map(entry => entry.name)
  }
  for (const mode of ["production", "development", "beta"]) expect(await build(mode)).toEqual(["background", "popup", "page-www"])
  expect(await build("livecheck")).toEqual(["livecheck", "livecheck-agent"])
})

test("the live check can read every job's answer, and the product's own pages keep the few they need", () => {
  const site = (name: string, inputPath: string) => jobSite({ name, inputPath })
  expect(site("livecheck", "src/entrypoints/livecheck.html")).toBe("all")
  expect(site("livecheck-agent", "src/entrypoints/livecheck-agent/index.ts")).toBe("all")
  expect(site("popup", "src/entrypoints/popup/index.html")).toBe("ui")
  expect(site("page-www", "src/entrypoints/page-www.ts")).toBe("www")
  expect(site("core-music", "src/entrypoints/core-music.ts")).toBe("music")
})

test("the live check is an extension of its own that never runs in private windows", () => {
  for (const browser of ["chrome", "firefox"]) {
    const manifest = liveCheckManifest({ browser, mode: "livecheck" })
    expect(manifest.incognito).toBe("not_allowed")
    expect(manifest.permissions).toEqual(["scripting"])
    expect(manifest.browser_specific_settings?.gecko?.id).toBe(browser === "firefox" ? "live-check@perchling.invalid" : undefined)
  }
})

test("a store ZIP with any live-check code fails, and the sources ZIP must keep it", () => {
  const archive = (name: string, files: Record<string, string>) => checkArchive({ name, entries: Object.keys(files), read: entry => files[entry] ?? "" })
  const clean = { "manifest.json": "{}", "background.js": "start()" }
  expect(archive("p-1.0.0-chrome.zip", clean)).toEqual([])
  expect(archive("p-1.0.0-chrome.zip", { ...clean, "livecheck.html": "" })).toHaveLength(1)
  expect(archive("p-1.0.0-firefox.zip", { ...clean, "chunks/a.js": 'addEventListener("pp-livecheck-ask")' })).toHaveLength(1)
  expect(archive("p-1.0.0-firefox.zip", { ...clean, "chunks/a.js": '"Perchling live check"' })).toHaveLength(1)
  expect(archive("p-1.0.0-firefox.zip", {})).toHaveLength(1)
  expect(archive("p-1.0.0-sources.zip", { "src/livecheck/agent.ts": "", "build/livecheck.ts": "" })).toEqual([])
  expect(archive("p-1.0.0-sources.zip", { "build/livecheck.ts": "" })).toHaveLength(1)
})

test("the package check runs wherever a store ZIP is built", () => {
  for (const file of [".github/workflows/ci.yml", ".github/workflows/release.yml"]) {
    const text = readFileSync(file, "utf8")
    expect(text.indexOf("bun run check:zip")).toBeGreaterThan(text.indexOf("bun run zip:firefox"))
  }
  expect(readFileSync("package.json", "utf8")).toContain("bun run zip:firefox && node tools/fixtures/svelte-pilot/check-archives.mjs && bun run check:zip")
})

test("two exported halves merge into the record the release accepts", () => {
  const record = mergeHalves([half("firefox"), half("chrome")], now)
  expect(validateRecord(record, "2.0.0", "major", now)).toBe("1".repeat(40))
})

test("halves that don't match, or didn't pass, make no record", () => {
  expect(mergeHalves([half("chrome")], now)).toBeString()
  expect(mergeHalves([half("chrome"), half("chrome")], now)).toBeString()
  expect(mergeHalves([half("chrome"), half("firefox", { commit: "2".repeat(40) })], now)).toBeString()
  expect(mergeHalves([half("chrome"), half("firefox", { version: "2.0.1" })], now)).toBeString()
  expect(mergeHalves([half("chrome", { version: "../2" }), half("firefox", { version: "../2" })], now)).toBeString()
  expect(mergeHalves([half("chrome"), half("firefox")], now + 8 * 86400000)).toBeString()
  expect(half("chrome", { results: { www: passing("www") } })).toBeString()
  const failed = structuredClone(half("chrome")) as { run: { checks: Record<string, string> } }
  failed.run.checks.quietness = "fail"
  expect(mergeHalves([failed, half("firefox")], now)).toBeString()
})
