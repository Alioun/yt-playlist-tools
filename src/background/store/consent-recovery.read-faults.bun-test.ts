// Pins the four retained recoveries against one fault at every store read they make: a read failure or a foreign change to the records.
// Entry n of read-faults.json records the fault at read n: the recovery outcome, the writes it made and the work a fresh review still offers.
// The last entry faults past the final read, so its recovery runs clean and reads fewer times than n.
import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import type { JsonObject } from "../../shared/contracts/json"
import { origin, retained, retainedSelection, v1Owner, v1Selection, installation, installationInput, newInstallationOwner, newInstallationInput } from "../../../tools/fixtures/consent-recovery/cases"
import expected from "../../../tools/fixtures/consent-recovery/read-faults.json"

type Owner = Awaited<ReturnType<typeof retained>>
type Input = Parameters<Owner["writer"]["recoverWithdrawnWork"]>[1]
type Flow = { readonly owner: () => Promise<Pick<Owner, "h" | "writer">>; readonly input: (writer: Owner["writer"]) => Promise<Input> }

const flows: Record<keyof typeof expected, Flow> = {
  "retained-agreement": { owner: retained, input: retainedSelection },
  "retained-v1-acceptance": { owner: v1Owner, input: v1Selection },
  "retained-installation": { owner: installation, input: async writer => (await installationInput(writer)).input },
  "retained-installation-acceptance": { owner: newInstallationOwner, input: async writer => (await newInstallationInput(writer)).input }
}

function normalized(value: unknown, readError: Error): unknown {
  if (value === readError) return "read-error"
  if (value instanceof Error) return `Error: ${value.message}`
  if (Array.isArray(value)) return value.map(item => normalized(item, readError))
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalized(item, readError)]))
  return value
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16)

async function outcome(flow: Flow, fault: "read" | "drift", at: number) {
  const { h, writer } = await flow.owner()
  const input = await flow.input(writer)
  let reads = 0
  h.get(async () => {
    if (++reads !== at) return
    h.get(undefined)
    if (fault === "read") throw h.readError
    h.foreign(records => {
      records.unrelated = { foreign: at }
    })
  })
  const result = normalized(await writer.recoverWithdrawnWork(origin, input), h.readError) as JsonObject
  h.get(undefined)
  const after = await writer.readWithdrawnWork(origin)
  await writer.dispose()
  const field = (name: string) => (result[name] && typeof result[name] === "object" ? (result[name] as JsonObject) : undefined)
  return {
    reads,
    kind: result.kind,
    operation: result.operation ?? field("completion")?.operation,
    stage: result.stage,
    reason: result.reason,
    error: result.error,
    observation: field("observation")?.kind,
    check: field("completionCheck")?.kind,
    writes: h.writes.length,
    work: after.kind === "held" ? after.work.map(view => view.kind) : after.kind,
    result: digest(result),
    records: digest(h.records())
  }
}

for (const [name, flow] of Object.entries(flows))
  for (const fault of ["read", "drift"] as const)
    expected[name as keyof typeof flows][fault].forEach((entry, index) =>
      test(`${name} with a ${fault} fault at read ${index + 1}`, async () => {
        expect(await outcome(flow, fault, index + 1)).toEqual<unknown>(entry)
      })
    )

test("the sweep reaches past the last read of every recovery", () => {
  for (const name of Object.keys(flows))
    for (const fault of ["read", "drift"] as const) {
      const entries = expected[name as keyof typeof flows][fault]
      expect(entries.at(-1)!.reads).toBeLessThan(entries.length)
    }
})
