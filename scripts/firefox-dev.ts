import { readFileSync, writeFileSync } from "node:fs"
import { expectedManifest, manifestDifferences } from "./check-manifest"

const developmentId = "{5544b530-3003-4c1d-8773-dc02cc7fd803}"

const [command, path] = process.argv.slice(2)
if (!path || (command !== "prepare" && command !== "check")) throw new Error("Usage: firefox-dev.ts prepare|check <manifest.json>")

const base = JSON.parse(readFileSync("package.json", "utf8")).version
const version = `${base}.${process.env.GITHUB_RUN_NUMBER}`
if (!/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}\.[1-9]\d{0,8}$/.test(version)) throw new Error("Invalid development version")

const expected = expectedManifest({ browser: "firefox", beta: false }, base)
const { gecko } = expected.browser_specific_settings as { gecko: { id: string } }
if (gecko.id === developmentId || (command === "check" && process.env.FIREFOX_EXTENSION_ID !== developmentId)) throw new Error("Unexpected Firefox development ID")

const manifest = JSON.parse(readFileSync(path, "utf8"))
function check() {
  const differences = manifestDifferences(manifest, expected)
  if (differences.length) throw new Error(differences.join("\n"))
}

if (command === "prepare") check()
expected.name = "Perchling Dev for YouTube™"
expected.short_name = "Perchling Dev"
expected.version = version
gecko.id = developmentId
if (command === "prepare") writeFileSync(path, JSON.stringify(expected, null, 2) + "\n")
else check()
console.log(version)
