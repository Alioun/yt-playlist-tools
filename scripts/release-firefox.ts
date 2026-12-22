import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { amoRequest } from "./amo-version"
import { expectedManifest, manifestDifferences } from "./check-manifest"

const addons = "https://addons.mozilla.org/api/v5/addons/addon"
type ListedVersion = {
  version: string
  channel: string
  is_disabled: boolean
  is_source_editable: boolean
  source: string | null
  file: { status: string; hash: string; url: string }
}

const digest = (data: Uint8Array) => "sha256:" + createHash("sha256").update(data).digest("hex")

function compareSigned(zip: string, signed: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), "listed-"))
  try {
    const xpi = join(dir, "signed.xpi")
    writeFileSync(xpi, signed)
    execFileSync("unzip", ["-q", zip, "-d", join(dir, "expected")])
    execFileSync("unzip", ["-q", xpi, "-d", join(dir, "signed")])
    execFileSync("scripts/check-signed-build.sh", [join(dir, "expected"), join(dir, "signed")])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function listedRelease(command: string, env: NodeJS.ProcessEnv, directory: string, request: typeof amoRequest, submit: (zip: string, sources: string, metadata: string) => void) {
  const { VERSION: version, AMO_GUID: id, AMO_SLUG: slug } = env
  if (!version || !/^(?:[2-9]|[1-9]\d+)\.\d+\.\d+$/.test(version) || id !== "{cc70cd21-2cc6-444b-bd89-496909346091}" || slug !== "youtube-playlist-tools") throw new Error("Unexpected listed target")
  const archive = (suffix: string) => {
    const names = readdirSync(directory).filter(name => name.endsWith(suffix))
    if (names.length !== 1) throw new Error(`Expected one ${suffix} package`)
    return join(directory, names[0]!)
  }
  const zip = archive("-firefox.zip")
  const sources = archive("-sources.zip")
  const manifest = JSON.parse(execFileSync("unzip", ["-p", zip, "manifest.json"], { encoding: "utf8" }))
  if (manifestDifferences(manifest, expectedManifest({ browser: "firefox", beta: false }, version)).length) throw new Error("Unexpected listed manifest")
  const listing = await request(`${addons}/${slug}/`)
  if (!listing.ok) throw new Error("Cannot verify the existing Firefox listing")
  const addon = await listing.json()
  const current = addon.current_version?.version
  const latest = addon.latest_listed_version?.version
  if (addon.guid !== id || !env.PREVIOUS || (current !== env.PREVIOUS && current !== version) || (latest !== current && latest !== version))
    throw new Error("Unexpected current or pending Firefox version")
  const url = `${addons}/${encodeURIComponent(id)}/versions/v${version}/`
  async function download(url: string) {
    const response = await request(url)
    if (!response.ok) throw new Error("Cannot verify AMO download")
    return new Uint8Array(await response.arrayBuffer())
  }
  async function inspect() {
    const response = await request(url)
    if (response.status === 404) return "missing"
    if (!response.ok) throw new Error("Unknown AMO version state")
    const details: ListedVersion = await response.json()
    const { file, source } = details
    if (details.channel !== "listed" || details.version !== version || details.is_disabled !== false || !file) throw new Error("Unexpected AMO version")
    if (file.status === "public") {
      const signed = await download(file.url)
      if (digest(signed) !== file.hash) throw new Error("AMO download hash mismatch")
      compareSigned(zip, signed)
    } else if (file.status !== "unreviewed" || digest(readFileSync(zip)) !== file.hash) {
      throw new Error("Rejected, unknown or mismatched AMO file")
    }
    if (source === null && details.is_source_editable === true) return "no-source"
    if (typeof source !== "string" || !source || digest(await download(source)) !== digest(readFileSync(sources))) throw new Error("Cannot verify AMO sources")
    return file.status
  }

  let state = await inspect()
  if (latest !== (state === "missing" ? env.PREVIOUS : version) || (current === version && state === "missing")) throw new Error("Listing and version disagree")
  if (command === "inspect") return state
  if (command === "verify") {
    if (state !== "public" || current !== version) throw new Error("Signed listed package has not been verified")
    return state
  }
  if (command !== "submit") throw new Error("Expected inspect, submit or verify")
  if (state === "missing") {
    const attempt = Number(env.GITHUB_RUN_ATTEMPT)
    if (!Number.isSafeInteger(attempt) || attempt < 1 || (attempt > 1 && env.SKIPPED_UPLOADS !== String(attempt - 1)) || env.OBSERVED_STATE !== "missing")
      throw new Error("Inspect the previous upload before retrying a missing version")
    submit(zip, sources, join(directory, "listed-metadata.json"))
    state = await inspect()
  }
  if (state === "no-source") {
    const form = new FormData()
    form.set("source", new File([readFileSync(sources)], basename(sources)))
    if (!(await request(url, form)).ok) throw new Error("AMO source upload failed")
    state = await inspect()
  }
  if (state !== "public" && state !== "unreviewed") throw new Error("AMO submission is incomplete")
  return state
}

if (import.meta.main) {
  const result = await listedRelease(process.argv[2] ?? "", process.env, "dist", amoRequest, (zip, sources, metadata) => {
    const { release_notes } = JSON.parse(readFileSync("dist/amo-metadata.json", "utf8")).version
    writeFileSync(metadata, JSON.stringify({ version: { release_notes } }))
    execFileSync("bunx", ["wxt", "submit", "--firefox-zip", zip, "--firefox-sources-zip", sources], {
      env: { ...process.env, FIREFOX_EXTENSION_ID: process.env.AMO_SLUG, FIREFOX_CHANNEL: "listed", FIREFOX_AMO_METADATA_FILE: metadata },
      stdio: "ignore"
    })
  }).catch(() => {
    console.error("::error::Check the listing, version, files and review status on AMO before retrying.")
    process.exit(1)
  })
  if (process.argv[2] === "inspect" && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `state=${result}\n`)
  console.log(`AMO version state: ${result}`)
}
