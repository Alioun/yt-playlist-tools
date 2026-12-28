import assert from "node:assert/strict"
import { chromium, firefox } from "playwright"
import { createBench } from "./bench.mjs"
import { episodeCases } from "./episode-cases.mjs"
import { gatherCases } from "./gather-cases.mjs"
import { musicCases } from "./music-cases.mjs"
import { pickerCases } from "./picker-cases.mjs"
import { statusCases } from "./status-cases.mjs"

const [, , browser, only = "", build = ".output"] = process.argv
const engine = { chromium, firefox }[browser]
assert.ok(engine, "name a browser, chromium or firefox")
const chosen = Object.entries({ ...episodeCases, ...statusCases, ...pickerCases, ...musicCases, ...gatherCases }).filter(([name]) => name.startsWith(only))
assert.ok(chosen.length, "no case starts with " + only)
for (const [name, run] of chosen) {
  const bench = await createBench(engine, { build, privateWindows: name.includes("private"), faults: name.includes("settings") })
  try {
    await run({ bench })
    console.log("PASS", name)
  } catch (error) {
    const [, ...frames] = error.stack.split("\n    at ")
    console.log("FAIL", name, error.message, "\n    at", frames.filter(frame => frame.includes("cases.mjs")).join("\n    at "))
    process.exitCode = 1
  } finally {
    await bench.close()
  }
}
