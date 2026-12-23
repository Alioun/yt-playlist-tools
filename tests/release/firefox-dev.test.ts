import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { version } from "../../package.json"
import { expectedManifest } from "../../scripts/check-manifest"

const publicId = "{cc70cd21-2cc6-444b-bd89-496909346091}"
const devId = "{5544b530-3003-4c1d-8773-dc02cc7fd803}"
const ci = Bun.YAML.parse(readFileSync(".github/workflows/ci.yml", "utf8")) as { jobs: Record<string, { env: Record<string, string>; steps: { run?: string }[] }> }

test("only the unlisted development identity passes the signing and download checks", () => {
  const job = ci.jobs["sign-firefox"]!
  expect(job.env.FIREFOX_EXTENSION_ID).toBe(devId)
  expect(job.steps.find(step => step.run?.includes("web-ext sign"))?.run).toContain("--channel unlisted")
  const dir = mkdtempSync(join(tmpdir(), "firefox-dev-"))
  try {
    const path = join(dir, "manifest.json")
    const run = (command: string, id: string, number = "277") =>
      spawnSync(process.execPath, ["--no-env-file", "scripts/firefox-dev.ts", command, path], { env: { GITHUB_RUN_NUMBER: number, FIREFOX_EXTENSION_ID: id }, encoding: "utf8" })
    const original = expectedManifest({ browser: "firefox", beta: false }, version)
    writeFileSync(path, JSON.stringify(original))
    expect(run("check", devId).status).toBe(1)
    expect(run("prepare", "", "1.2").status).toBe(1)
    expect(run("prepare", "").status).toBe(0)
    const dev = JSON.parse(readFileSync(path, "utf8"))
    expect(dev).toMatchObject({ name: "Perchling Dev for YouTube™", version: `${version}.277`, browser_specific_settings: { gecko: { id: devId } } })
    expect(dev.browser_specific_settings.gecko).not.toHaveProperty("update_url")
    expect(run("check", devId).stdout.trim()).toBe(`${version}.277`)
    for (const id of ["", publicId, "another-id"]) expect(run("check", id).status).toBe(1)
    expect(run("prepare", "").status).toBe(1)
    dev.browser_specific_settings.gecko.id = publicId
    writeFileSync(path, JSON.stringify(dev))
    expect(run("check", devId).status).toBe(1)
    expect(run("check", publicId).status).toBe(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("version queries, source recovery and the signed download stay on the unlisted development ID", () => {
  const dir = mkdtempSync(join(tmpdir(), "firefox-amo-"))
  try {
    const fake = join(dir, "fake.ts")
    const sources = join(dir, "sources.zip")
    writeFileSync(sources, "fake sources")
    writeFileSync(
      fake,
      `
      globalThis.fetch = async (url, options) => {
        if (url === "https://addons.mozilla.org/download") return new Response("signed")
        if (url !== "https://addons.mozilla.org/api/v5/addons/addon/%7B5544b530-3003-4c1d-8773-dc02cc7fd803%7D/versions/v2.0.0.277/") throw new Error("Wrong target")
        if (options.method === "PATCH") {
          if (await options.body.get("source").text() !== "fake sources") throw new Error("Wrong sources")
          return new Response(null, {status: 204})
        }
        return Response.json({version: "2.0.0.277", channel: process.env.CHANNEL, is_disabled: false, file: {status: "public", url: "https://addons.mozilla.org/download"}, source: null})
      }
    `
    )
    const run = (command: string, id = devId, channel = "unlisted") =>
      spawnSync(process.execPath, ["--no-env-file", "--preload", fake, "scripts/amo-version.ts", command, "2.0.0.277", command === "attach-source" ? sources : dir], {
        env: { CHANNEL: channel, FIREFOX_EXTENSION_ID: id, FIREFOX_JWT_ISSUER: "dummy", FIREFOX_JWT_SECRET: "dummy" },
        encoding: "utf8"
      })
    expect(run("status").stdout.trim()).toBe("no-source")
    expect(run("attach-source").status).toBe(0)
    expect(run("download").status).toBe(0)
    expect(readFileSync(join(dir, "signed.xpi"), "utf8")).toBe("signed")
    for (const command of ["status", "attach-source", "download"]) {
      expect(run(command, publicId).status).toBe(1)
      expect(run(command, devId, "listed").status).toBe(1)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
