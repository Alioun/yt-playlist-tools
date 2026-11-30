import { expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { fixtures, history, readControls, readers } from "./fixture-controls"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const controls = readControls(repo)

function occurrences(text: string, needle: string): number {
  let count = 0
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) count++
  return count
}

// Inventories name controls in their file name. Patches are controls or negatives whatever their name.
function controlFiles(): string[] {
  const root = join(repo, fixtures)
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && (/(control|mutation)[^/]*\.json$/i.test(entry.name) || entry.name.endsWith(".patch")))
    .map(entry => relative(root, join(entry.parentPath, entry.name)))
    .sort()
}

test("every control-like file under tools/fixtures is read or named as history", () => {
  const patches = new Set(controls.flatMap(control => (control.patch ? [relative(fixtures, control.patch)] : [])))
  const historical = (file: string) => Object.keys(history).some(entry => (entry.endsWith("/") ? file.startsWith(entry) : file === entry))
  expect(controlFiles().filter(file => !(file in readers) && !patches.has(file) && !historical(file))).toEqual([])
})

test("every history entry still exists", () => {
  expect(Object.keys(history).filter(entry => !existsSync(join(repo, fixtures, entry)))).toEqual([])
})

test("every control anchor names an existing file and occurs as often as its record says", () => {
  const sources = new Map<string, string | undefined>()
  const read = (path: string) => {
    if (!sources.has(path)) sources.set(path, existsSync(join(repo, path)) ? readFileSync(join(repo, path), "utf8") : undefined)
    return sources.get(path)
  }
  const stale = controls.flatMap(control =>
    control.anchors.flatMap(anchor => {
      const text = read(anchor.path)
      const where = `${control.inventory} ${control.id} ${anchor.path}`
      if (text === undefined) return [`${where}: file is missing`]
      if (anchor.line !== undefined) return text.split("\n")[anchor.line - 1] === anchor.before ? [] : [`${where}:${anchor.line}: line differs from the anchor`]
      const found = occurrences(text, anchor.before)
      return found === anchor.count ? [] : [`${where}: anchor occurs ${found} times, record says ${anchor.count}`]
    })
  )
  expect(stale).toEqual([])
  expect(controls.length).toBeGreaterThan(0)
})

test("every control patch exists and applies to the current tree", () => {
  const failed = controls.flatMap(control => {
    if (!control.patch) return []
    const where = `${control.inventory} ${control.id} ${control.patch}`
    if (!existsSync(join(repo, control.patch))) return [`${where}: patch is missing`]
    const check = Bun.spawnSync(["git", "apply", "--check", control.patch], { cwd: repo, stdout: "ignore", stderr: "pipe" })
    return check.exitCode === 0 ? [] : [`${where}: ${check.stderr.toString().trim().split("\n")[0]}`]
  })
  expect(failed).toEqual([])
})
