import { describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { readSources } from "./checker"
import { ownerPropertyFindings } from "./owner-properties"

const root = fileURLToPath(new URL("../../", import.meta.url))

test("the names the background build renames stay on the owner's own objects", () => {
  expect(ownerPropertyFindings(readSources(root))).toEqual([])
})

describe("owner property findings", () => {
  const owner = "src/background/store/owner-example.ts"
  const findings = (ownerText: string, otherText = "") =>
    ownerPropertyFindings([
      { file: owner, text: ownerText },
      { file: "src/background/other.ts", text: otherText }
    ]).filter(finding => !finding.startsWith("no owner module uses"))

  test("another module that names one fails", () => {
    expect(findings("", "const ownerAccess = 1")).toEqual(["src/background/other.ts names the owner property ownerAccess"])
  })

  test("a string, a foreign receiver, a foreign destructure or a foreign object fails", () => {
    expect(findings('records["ingress"]')).toEqual([`${owner}:1 spells ingress as a string`])
    expect(findings("raw.interimResult")).toEqual([`${owner}:1 reads interimResult from raw`])
    expect(findings("const { quietUntil } = raw")).toEqual([`${owner}:1 destructures quietUntil from something other than owner`])
    expect(findings("storage.set({ observedGate: 1 })")).toEqual([`${owner}:1 builds an object with observedGate`])
  })

  test("the coordinator, its state and the command records pass", () => {
    const text = [
      "export function createOwnerExample(owner) {",
      "  const ownerState = { quietUntil: 0 }",
      "  const { removalPort } = owner",
      "  owner.ownerCommands.flush.ingress(owner.ownerState.quietUntil, ownerState.interimResult)",
      "  return { acceptJoin: () => removalPort }",
      "}"
    ].join("\n")
    expect(findings(text)).toEqual([])
  })

  test("a listed name no owner module uses fails", () => {
    expect(ownerPropertyFindings([])).toContain("no owner module uses ownerState; drop it from build/owner-properties.ts")
  })
})
