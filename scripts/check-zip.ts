// The live check (src/livecheck/) must never ship. Fails if a store ZIP holds any of it, or if the sources ZIP lost it.
import { execFileSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { join } from "node:path"

const marker = /live-?\s?check/i
const textFile = /\.(?:js|mjs|css|html|json)$/
const kept = ["src/livecheck/agent.ts", "build/livecheck.ts"]

export type Archive = { name: string; entries: readonly string[]; read(entry: string): string }

export function checkArchive({ name, entries, read }: Archive): string[] {
  if (!entries.length) return [`${name}: empty`]
  if (name.endsWith("-sources.zip")) return kept.filter(file => !entries.includes(file)).map(file => `${name}: ${file} is missing`)
  return entries.filter(entry => marker.test(entry) || (textFile.test(entry) && marker.test(read(entry)))).map(entry => `${name}: ${entry} holds live-check code`)
}

function open(directory: string, name: string): Archive {
  const path = join(directory, name)
  const unzip = (...args: string[]) => execFileSync("unzip", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  return { name, entries: unzip("-Z1", path).split("\n").filter(Boolean), read: entry => unzip("-p", path, entry) }
}

if (import.meta.main) {
  const directory = process.argv[2] ?? ".output"
  const names = readdirSync(directory).filter(name => /-(?:chrome|firefox|sources)\.zip$/.test(name))
  const problems = names.some(name => !name.endsWith("-sources.zip")) ? names.flatMap(name => checkArchive(open(directory, name))) : [`${directory}: no store ZIP`]
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exit(1)
  console.log(`No live-check code in the store ZIPs: ${names.join(", ")}`)
}
