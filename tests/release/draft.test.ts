import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { reserveDraft } from "../../scripts/release-draft"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function github() {
  const dir = mkdtempSync(join(tmpdir(), "fake-draft-"))
  dirs.push(dir)
  for (const file of ["release-notes.md", "checked-firefox.zip", "amo-metadata.json"]) writeFileSync(join(dir, file), file)
  const tag = { name: "v2.0.0", commit: { sha: "candidate" } }
  const asset = (name: string) => ({ name, state: "uploaded", digest: "sha256:" + createHash("sha256").update(name).digest("hex") })
  const release = { tag_name: tag.name, target_commitish: "candidate", body: "release-notes.md", draft: true, prerelease: false, assets: [asset("release-notes.md"), asset("checked-firefox.zip")] }
  const tags: (typeof tag)[] = []
  const releases: (typeof release)[] = []
  const writes: string[] = []
  const gh = (...args: string[]) => {
    if (args.at(-1) === "repos/owner/repo/tags") return JSON.stringify([tags])
    if (args.at(-1) === "repos/owner/repo/releases") return JSON.stringify([releases])
    expect(args.join(" ")).not.toContain("amo-metadata.json")
    expect(args).not.toContain("--clobber")
    if (args[1] === "repos/owner/repo/git/refs") {
      expect(args).toContain("ref=refs/tags/v2.0.0")
      expect(args).toContain("sha=candidate")
      tags.push(tag)
      writes.push("reserve")
    } else if (args[1] === "create") {
      expect(args).toContain("--draft")
      expect(args).toContain("--verify-tag")
      expect(args).toContain(join(dir, "checked-firefox.zip"))
      releases.push(release)
      writes.push("draft")
    } else if (args[1] === "upload") {
      expect(args.slice(5)).toEqual([join(dir, "checked-firefox.zip")])
      release.assets.push(asset("checked-firefox.zip"))
      writes.push("replace missing")
    } else throw new Error("Unexpected GitHub write")
    return ""
  }
  return { tags, tag, releases, release, writes, run: () => reserveDraft("owner/repo", "2.0.0", "candidate", "1.4.5", dir, gh) }
}

test("reserve a single commit, create a draft and resume only missing uploads", () => {
  const { run, writes, release } = github()
  run()
  run()
  expect(writes).toEqual(["reserve", "draft"])
  release.assets.pop()
  run()
  expect(writes).toEqual(["reserve", "draft", "replace missing"])
  release.assets[0]!.digest = "changed"
  expect(run).toThrow()
  expect(writes).toHaveLength(3)
})

test("a conflicting tag, pending draft or unrecognized prior release blocks all writes", () => {
  const { tags, tag, release, releases, run, writes } = github()
  tags.push({ ...tag, commit: { sha: "other" } })
  expect(run).toThrow()
  tags.pop()
  releases.push(release)
  expect(run).toThrow()
  tags.push(tag)
  release.target_commitish = "other"
  expect(run).toThrow()
  releases.pop()
  tags.push({ ...tag, name: "v1.99.1" })
  expect(run).toThrow()
  expect(writes).toEqual([])
})
