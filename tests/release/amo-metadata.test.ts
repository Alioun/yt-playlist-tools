import { afterEach, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { buildAmoMetadata } from "../../scripts/amo-metadata"

const root = resolve(import.meta.dir, "../..")
const fromRepo = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined)
const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function runCli(...args: string[]) {
  const directory = mkdtempSync(join(tmpdir(), "amo-metadata-"))
  directories.push(directory)
  const out = join(directory, "amo-metadata.json")
  const ran = spawnSync(process.execPath, ["scripts/amo-metadata.ts", ...args, "--out", out], { cwd: root, encoding: "utf8" })
  return { status: ran.status, stdout: ran.stdout, metadata: existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : undefined }
}

test("release notes go to AMO as a locale object, never a plain string", () => {
  const { metadata } = buildAmoMetadata({ version: "2.0.0", kind: "major", channel: "stable", previous: "1.4.5", read: fromRepo })
  expect(metadata.version.release_notes).toEqual({ "en-US": expect.stringContaining("YouTube Playlist Tools is now Perchling for YouTube™") })
})

test("maintainer comments never reach AMO", () => {
  const { metadata } = buildAmoMetadata({ version: "2.0.0", kind: "major", channel: "stable", previous: "1.4.5", read: fromRepo })
  expect(metadata.version.approval_notes).toStartWith("What this is\n")
  expect(metadata.version.approval_notes).not.toContain("<!--")
  expect(metadata.version.approval_notes).not.toContain("PROVISIONAL")
  expect(metadata.version.approval_notes).toContain("tabs.query({ windowId, url })")
})

test("a strict stable release passes with the reviewer test account left for its own step", () => {
  const { template, problems, deferred, metadata } = buildAmoMetadata({ version: "2.0.0", kind: "major", channel: "stable", previous: "1.4.5", read: fromRepo })
  expect(template).toBe("full")
  expect(problems).toEqual([])
  expect(deferred).toEqual(["{email}", "{password}", "{code1}", "{code2}"])
  expect(metadata.version.approval_notes).toContain("- {email} / {password}, with the backup codes {code1} and {code2} for Google's sign-in check.")

  const strict = runCli("--version", "2.0.0", "--kind", "major", "--channel", "stable", "--previous", "1.4.5", "--strict")
  expect(strict.stdout).not.toContain("::error::")
  expect(strict.stdout).toContain("::notice::Left for the reviewer test-account step: {email}, {password}, {code1}, {code2}")
  expect(strict.status).toBe(0)
  expect(strict.metadata.version.approval_notes).toContain("{email} / {password}")
})

test("a strict release still refuses every other unfilled placeholder in the reviewer notes", () => {
  const read = (path: string) => (path === "store/notes/reviewer-full.md" ? "Test account\n- {email} / {password}, codes {code1} and {code2}.\nTested by {reviewer} on {date}." : fromRepo(path))
  const { problems, deferred } = buildAmoMetadata({ version: "2.0.0", kind: "major", channel: "stable", previous: "1.4.5", read })
  expect(problems).toEqual(["store/notes/reviewer-full.md has no value for {reviewer}, {date}"])
  expect(deferred).toEqual(["{email}", "{password}", "{code1}", "{code2}"])
})

test("test-account placeholders outside the reviewer notes are still refused", () => {
  const read = (path: string) => (path === "store/release-notes/2.0.0.md" ? "Log in as {email}." : fromRepo(path))
  const { problems } = buildAmoMetadata({ version: "2.0.0", kind: "major", channel: "stable", previous: "1.4.5", read })
  expect(problems).toEqual(["store/release-notes/2.0.0.md has no value for {email}"])
})

test("a strict hotfix without its fix sentence fails even though the test account passes", () => {
  const read = (path: string) => (path === "store/release-notes/2.0.1.md" ? "- Auto-add works again." : fromRepo(path))
  const strict = runCli("--version", "2.0.1", "--kind", "patch", "--channel", "stable", "--previous", "2.0.0", "--strict")
  expect(strict.status).toBe(1)
  expect(strict.stdout).toContain("::error::store/notes/reviewer-hotfix.md has no value for {fix}")
  expect(strict.stdout).not.toContain("{fix}, {email}")
  const { problems } = buildAmoMetadata({ version: "2.0.1", kind: "patch", channel: "stable", previous: "2.0.0", read })
  expect(problems).toEqual(["store/notes/hotfix/2.0.1.md is missing", "store/notes/reviewer-hotfix.md has no value for {fix}"])
})

test("a hotfix takes its first sentence from its own file and names the release it follows", () => {
  const read = (path: string) =>
    path === "store/notes/hotfix/2.0.1.md"
      ? "<!-- for reviewers -->\nFixes auto-add after a YouTube change to the watch page's player data.\nIgnored second line."
      : path === "store/release-notes/2.0.1.md"
        ? "- Auto-add works again after a YouTube change."
        : fromRepo(path)
  const { template, metadata, problems } = buildAmoMetadata({ version: "2.0.1", kind: "patch", channel: "stable", previous: "2.0.0", read })
  expect(template).toBe("hotfix")
  expect(metadata.version.approval_notes).toStartWith(
    "Fixes auto-add after a YouTube change to the watch page's player data. No permission, data or listing changes. Same build instructions as 2.0.0, in SOURCE_CODE_REVIEW.md in the sources zip."
  )
  expect(problems).toEqual([])
})

test("a hotfix without its fix file or release notes is reported", () => {
  const { problems } = buildAmoMetadata({ version: "2.0.2", kind: "patch", channel: "stable", previous: "2.0.1", read: fromRepo })
  expect(problems).toContain("store/release-notes/2.0.2.md is missing")
  expect(problems).toContain("store/notes/hotfix/2.0.2.md is missing")
  expect(problems.some(problem => problem.includes("{fix}"))).toBe(true)
})

test("missing or empty instructions and incomplete private handoffs block releases", () => {
  for (const text of [undefined, "", "<!-- draft -->", "Test with {email}", "No account details"]) {
    const read = (path: string) => (path === "store/notes/reviewer-full.md" ? text : fromRepo(path))
    const result = buildAmoMetadata({ version: "2.0.0", kind: "major", channel: "stable", previous: "1.4.5", read })
    expect(result.problems.length).toBeGreaterThan(0)
  }
})
