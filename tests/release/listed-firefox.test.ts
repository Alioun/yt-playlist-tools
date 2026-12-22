import { afterEach, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expectedManifest } from "../../scripts/check-manifest"
import { listedRelease } from "../../scripts/release-firefox"

const env = { VERSION: "2.0.0", PREVIOUS: "1.4.5", AMO_GUID: "{cc70cd21-2cc6-444b-bd89-496909346091}", AMO_SLUG: "youtube-playlist-tools", GITHUB_RUN_ATTEMPT: "1", OBSERVED_STATE: "missing" }
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function store() {
  const dir = mkdtempSync(join(tmpdir(), "fake-listed-"))
  dirs.push(dir)
  const zip = join(dir, "checked-firefox.zip")
  const sources = join(dir, "checked-sources.zip")
  writeFileSync(sources, "verified sources")
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(expectedManifest({ browser: "firefox", beta: false }, env.VERSION)))
  writeFileSync(join(dir, "background.js"), "true")
  execFileSync("zip", ["-q", zip, "manifest.json", "background.js"], { cwd: dir })
  const file = { status: "unreviewed", hash: "sha256:" + createHash("sha256").update(readFileSync(zip)).digest("hex"), url: "https://addons.mozilla.org/download" }
  const version = { version: env.VERSION, channel: "listed", is_disabled: false, is_source_editable: true, source: "https://addons.mozilla.org/source" as string | null, file }
  const state = { exists: true, guid: env.AMO_GUID, source: "verified sources", lostResponse: false, failure: 0, current: "", latest: "" }
  const writes: string[] = []
  const request = async (url: string, form?: FormData) => {
    if (url.endsWith("/youtube-playlist-tools/"))
      return Response.json({
        guid: state.guid,
        current_version: { version: state.current || (version.file.status === "public" ? env.VERSION : env.PREVIOUS) },
        latest_listed_version: { version: state.latest || (state.exists ? env.VERSION : env.PREVIOUS) }
      })
    if (url === file.url) return new Response(readFileSync(zip))
    if (url === "https://addons.mozilla.org/source") return new Response(state.source)
    expect(url).toBe("https://addons.mozilla.org/api/v5/addons/addon/%7Bcc70cd21-2cc6-444b-bd89-496909346091%7D/versions/v2.0.0/")
    if (state.failure) return new Response(null, { status: state.failure })
    if (!state.exists) return new Response(null, { status: 404 })
    if (form) {
      expect(await (form.get("source") as File).text()).toBe("verified sources")
      writes.push("sources")
      version.source = "https://addons.mozilla.org/source"
    }
    return Response.json(version)
  }
  const submit = (upload: string, source: string) => {
    expect([upload, source]).toEqual([zip, sources])
    writes.push("package")
    state.exists = true
    if (state.lostResponse) throw new Error("Connection lost")
  }
  const run = (command: string, overrides = {}) => listedRelease(command, { ...env, ...overrides }, dir, request, submit)
  return { version, state, writes, run, dir, zip }
}

test("a missing submission gets one upload, even across a lost response and retry", async () => {
  const { state, writes, run } = store()
  state.exists = false
  state.lostResponse = true
  expect(await run("inspect")).toBe("missing")
  expect(writes).toEqual([])
  await expect(run("submit")).rejects.toThrow("Connection lost")
  expect(await run("submit", { GITHUB_RUN_ATTEMPT: "2" })).toBe("unreviewed")
  expect(writes).toEqual(["package"])
})

test("only a matching package gets missing sources, and pending review is not approval", async () => {
  const { version, writes, run } = store()
  version.source = null
  expect(await run("submit")).toBe("unreviewed")
  expect(await run("submit")).toBe("unreviewed")
  await expect(run("verify")).rejects.toThrow()
  version.file.status = "public"
  expect(await run("verify")).toBe("public")
  expect(writes).toEqual(["sources"])
})

test("a signed file with a valid store hash still has to match the checked payload", async () => {
  const { dir, version, run, writes, zip } = store()
  const other = join(dir, "other.xpi")
  writeFileSync(join(dir, "background.js"), "false")
  execFileSync("zip", ["-q", other, "manifest.json", "background.js"], { cwd: dir })
  const data = readFileSync(other)
  version.file.status = "public"
  version.file.hash = "sha256:" + createHash("sha256").update(data).digest("hex")
  const fake = async (url: string) => {
    if (url === version.file.url) return new Response(data)
    if (url.endsWith("/youtube-playlist-tools/")) return Response.json({ guid: env.AMO_GUID, current_version: version, latest_listed_version: version })
    return Response.json(version)
  }
  expect(readFileSync(zip)).not.toEqual(data)
  await expect(listedRelease("verify", env, dir, fake, () => writes.push("package"))).rejects.toThrow(/check-signed-build/)
  version.file.hash = "wrong"
  await expect(run("verify")).rejects.toThrow()
  expect(writes).toEqual([])
})

test("a conflicting public or pending listing stops the draft even when the candidate is absent", async () => {
  for (const mutation of [{ current: "2.1.0" }, { latest: "2.0.1" }, { latest: "2.0.0" }]) {
    const { state, writes, run } = store()
    Object.assign(state, { exists: false }, mutation)
    await expect(run("inspect")).rejects.toThrow()
    await expect(run("submit")).rejects.toThrow()
    expect(writes).toEqual([])
  }
})

test("a failed draft that skipped every previous submission permits the first upload", async () => {
  const { state, writes, run } = store()
  state.exists = false
  expect(await run("submit", { GITHUB_RUN_ATTEMPT: "2", SKIPPED_UPLOADS: "1" })).toBe("unreviewed")
  expect(writes).toEqual(["package"])
})

test("a retry after an interrupted upload cannot resubmit a missing version", async () => {
  const { state, writes, run } = store()
  state.exists = false
  await expect(run("submit", { GITHUB_RUN_ATTEMPT: "2" })).rejects.toThrow()
  await expect(run("submit", { GITHUB_RUN_ATTEMPT: "3", SKIPPED_UPLOADS: "1" })).rejects.toThrow()
  await expect(run("submit", { OBSERVED_STATE: "unreviewed" })).rejects.toThrow()
  expect(writes).toEqual([])
})

test("unknown, rejected or conflicting submissions cannot cause uploads", async () => {
  const { state, run, version, writes } = store()
  for (const overrides of [{ AMO_GUID: "" }, { AMO_SLUG: "perchling" }, { AMO_GUID: "{5544b530-3003-4c1d-8773-dc02cc7fd803}" }]) {
    await expect(run("submit", overrides)).rejects.toThrow()
  }
  for (const mutation of [{ failure: 503 }, { guid: "other listing" }, { source: "other sources" }]) {
    const original = { ...state }
    Object.assign(state, mutation)
    await expect(run("submit")).rejects.toThrow()
    Object.assign(state, original)
  }
  version.source = null
  for (const mutation of [{ channel: "unlisted" }, { version: "2.0.1" }, { is_disabled: true }, { is_source_editable: false }, { source: undefined }]) {
    const original = { ...version }
    Object.assign(version, mutation)
    await expect(run("submit")).rejects.toThrow()
    Object.assign(version, original)
  }
  for (const status of ["disabled", "unknown", "unreviewed"]) {
    version.file.status = status
    if (status === "unreviewed") version.file.hash = "other build"
    await expect(run("submit")).rejects.toThrow()
  }
  expect(writes).toEqual([])
})
