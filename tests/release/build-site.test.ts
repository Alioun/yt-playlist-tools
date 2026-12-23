import { afterEach, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync, cpSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createHash } from "node:crypto"
import { buildSite, GECKO_ID } from "../../scripts/build-site"

const root = resolve(import.meta.dir, "../..")
const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function outDir() {
  const directory = mkdtempSync(join(tmpdir(), "site-"))
  directories.push(directory)
  return join(directory, "_site")
}

const policyDate = "2026-12-01"
function siteFixture() {
  const fixture = outDir()
  mkdirSync(fixture, { recursive: true })
  for (const path of ["site", "assets"]) cpSync(join(root, path), join(fixture, path), { recursive: true })
  rmSync(join(fixture, "site/beta/updates.json"), { force: true })
  return fixture
}
function build() {
  const out = outDir()
  buildSite({ root: siteFixture(), out, policyDate, feed: "none" })
  const read = (path: string) => readFileSync(join(out, path), "utf8")
  return { out, read }
}

test("the public site keeps the listing link during review and never advertises a beta", () => {
  const { out, read } = build()
  for (const page of ["index.html", "privacy/index.html", "beta/index.html", "style.css", "assets/icon.svg", "assets/lockup-on-light.svg", "assets/lockup-on-dark.svg"]) {
    expect(existsSync(join(out, page))).toBe(true)
  }
  expect(existsSync(join(out, "beta/updates.json"))).toBe(false)
  expect(read("index.html")).toContain("YouTube Playlist Tools 1.4.5")
  for (const path of ["index.html", "beta/index.html"]) {
    expect(read(path)).toContain("https://addons.mozilla.org/firefox/addon/youtube-playlist-tools/")
    expect(read(path)).not.toMatch(/Try the beta|is in beta|\.xpi|1\.99|2\.0\.0 is available/)
  }
  expect(read("privacy/index.html")).toContain("Effective 1 December 2026.")
})

test("deployment needs a verified privacy date and an explicit decision about old feeds", () => {
  for (const policyDate of ["", "2026-02-31", "2026-13-01", "1.99.1"]) {
    expect(() => buildSite({ root, out: outDir(), policyDate, feed: "none" })).toThrow()
  }
  for (const feed of ["", "unknown", "a".repeat(64)]) {
    expect(() => buildSite({ root, out: outDir(), policyDate, feed })).toThrow()
  }
})

test("a required update manifest must match the verified bytes and contain a public add-on update", () => {
  const fixture = siteFixture()
  const out = outDir()
  const path = "site/beta/updates.json"
  const manifest = (updates: unknown[]) => JSON.stringify({ addons: { [GECKO_ID]: { updates } } })
  const pin = (text: string) => createHash("sha256").update(text).digest("hex")
  const good = manifest([{ version: "2.0.0", update_link: "https://example.com/release.xpi", update_hash: "sha256:" + "a".repeat(64) }])
  const deploy = (feed: string) => buildSite({ root: fixture, out, policyDate, feed })
  for (const bad of [manifest([]), manifest([{}]), good.replace(GECKO_ID, "other")]) {
    writeFileSync(join(fixture, path), bad)
    expect(() => deploy(pin(bad))).toThrow()
  }
  writeFileSync(join(fixture, path), good)
  expect(() => deploy("none")).toThrow()
  expect(() => deploy(pin(good + " "))).toThrow()
  deploy(pin(good))
  expect(readFileSync(join(out, "beta/updates.json"), "utf8")).toBe(good)
})

test("the site is static: no scripts, no third-party fonts or styles, nothing left to fill", () => {
  const { out, read } = build()
  const pages = readdirSync(out, { recursive: true, encoding: "utf8" }).filter(path => path.endsWith(".html"))
  expect(pages.sort()).toEqual(["beta/index.html", "index.html", "privacy/index.html"])
  for (const page of pages) {
    const html = read(page)
    expect(html).not.toMatch(/<script|<iframe/i)
    expect(html).not.toMatch(/<link[^>]+href="https?:/i)
    expect(html).not.toMatch(/<img[^>]+src="https?:/i)
    expect(html).not.toContain("{{")
    expect(html).toContain("Not affiliated with or endorsed by YouTube or Google. YouTube and YouTube Music are trademarks of Google LLC. Use of these trademarks is subject to Google Permissions.")
  }
  expect(read("style.css")).not.toMatch(/@import|url\(/)
})

test("the home page links the privacy policy, one click from the homepage as Chrome requires", () => {
  const { read } = build()
  expect(read("index.html")).toContain(`<a href="privacy/">privacy policy</a>`)
  expect(read("privacy/index.html")).toContain("The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.")
})

test("the command line builds an offline site", () => {
  const out = outDir()
  const ran = spawnSync(process.execPath, ["scripts/build-site.ts", "--out", out, "--offline"], { cwd: root, encoding: "utf8" })
  expect(ran.status).toBe(0)
  expect(readFileSync(join(out, "privacy/index.html"), "utf8")).toContain("Preview")
  expect(existsSync(join(out, "privacy/index.html"))).toBe(true)
})
