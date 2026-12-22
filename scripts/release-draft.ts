import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"

type Tag = { name: string; commit: { sha: string } }
type Release = {
  tag_name: string
  target_commitish: string
  draft: boolean
  prerelease: boolean
  body: string
  assets: { name: string; digest: string; state: string }[]
}

export function reserveDraft(repo: string, version: string, sha: string, previous: string, directory: string, gh: (...args: string[]) => string) {
  const tag = `v${version}`
  const files = readdirSync(directory).filter(name => name.endsWith(".zip") || ["manifest.chrome.json", "manifest.firefox.json", "release-notes.md", "candidate.txt", "SHA256SUMS"].includes(name))
  const path = (name: string) => `${directory}/${name}`
  const notes = readFileSync(path("release-notes.md"), "utf8").trim()
  const digest = (name: string) =>
    "sha256:" +
    createHash("sha256")
      .update(readFileSync(path(name)))
      .digest("hex")
  const digests = new Map(files.map(name => [name, digest(name)]))
  const api = `repos/${repo}`
  const list = (endpoint: string) => {
    const pages = JSON.parse(gh("api", "--paginate", "--slurp", `${api}/${endpoint}`))
    if (!Array.isArray(pages) || !pages.length || !pages.every(Array.isArray)) throw new Error("Missing GitHub history")
    return pages.flat()
  }

  function inspect() {
    const tags: Tag[] = list("tags")
    const releases: Release[] = list("releases")
    const drafts = releases.filter(r => r.draft)
    const published = releases.filter(r => !r.draft)
    const reserved = tags.find(t => t.name === tag)
    if (reserved && reserved.commit.sha !== sha) throw new Error("Tag belongs to another commit")
    if (drafts.length > 1 || drafts.some(r => r.tag_name !== tag || !reserved || r.target_commitish !== sha || r.body.trim() !== notes || r.prerelease)) {
      throw new Error("Resolve the conflicting GitHub draft")
    }
    const history = tags.filter(t => t.name.startsWith("v") && t.name !== tag).map(t => t.name)
    if (published.some(r => r.prerelease || !history.includes(r.tag_name)) || history.some(name => !published.some(r => r.tag_name === name))) {
      throw new Error("Git tags disagree with published releases")
    }
    const last = history.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1)
    if ((last ?? "v1.4.5") !== "v" + previous) throw new Error("Release history changed since the build")
    const draft = drafts[0]
    const missing = new Set(files)
    for (const asset of draft?.assets ?? []) {
      if (!missing.delete(asset.name) || asset.state !== "uploaded" || asset.digest !== digests.get(asset.name)) throw new Error("Conflicting GitHub draft asset")
    }
    return { reserved, draft, missing }
  }

  const { reserved, draft, missing } = inspect()
  if (!reserved) gh("api", `${api}/git/refs`, "-f", `ref=refs/tags/${tag}`, "-f", `sha=${sha}`)
  if (!draft) {
    gh("release", "create", tag, "--repo", repo, "--draft", "--verify-tag", "--target", sha, "--title", tag, "--notes-file", path("release-notes.md"), ...files.map(path))
  } else if (missing.size) {
    gh("release", "upload", tag, "--repo", repo, ...Array.from(missing, path))
  }
  const after = inspect()
  if (!after.draft || after.missing.size) throw new Error("Incomplete GitHub draft")
}

if (import.meta.main) {
  const { GITHUB_REPOSITORY, GITHUB_SHA, VERSION, PREVIOUS } = process.env
  if (!GITHUB_REPOSITORY || !GITHUB_SHA || !VERSION || !PREVIOUS) throw new Error("Missing GitHub release inputs")
  reserveDraft(GITHUB_REPOSITORY, VERSION, GITHUB_SHA, PREVIOUS, "dist", (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }))
}
