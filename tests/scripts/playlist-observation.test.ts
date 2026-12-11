import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { errorData, writePlaylistObservation } from "../../tools/fixtures/withdrawn-document-recovery/run"

test("playlist digest hashes the full observation across chunks and keeps output compact", () => {
  const value = { events: [{ kind: "recovered", error: new Error("probe"), ignored: undefined }], stores: ["雪".repeat(70000), { local: null }], missing: [undefined] }
  const stream = JSON.stringify(value, errorData, 2) + "\n"
  const output: string[] = []
  writePlaylistObservation(value, chunk => output.push(chunk))
  expect(output).toHaveLength(1)
  expect(output[0]!.length).toBeLessThan(512)
  expect(JSON.parse(output[0]!)).toEqual({
    counts: { objects: 4, arrays: 3, values: 6 },
    bytes: Buffer.byteLength(stream),
    sha256: createHash("sha256").update(stream).digest("hex")
  })
  const changed: string[] = []
  writePlaylistObservation({ ...value, events: [{ kind: "pending" }] }, chunk => changed.push(chunk))
  expect(JSON.parse(changed[0]!).sha256).not.toBe(JSON.parse(output[0]!).sha256)
})

test("playlist digest rejects a circular observation", () => {
  const value: unknown[] = []
  value.push(value)
  expect(() => writePlaylistObservation(value, () => {})).toThrow("Converting circular structure to JSON")
})
