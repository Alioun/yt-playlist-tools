import { beforeEach, expect, mock, spyOn, test } from "bun:test"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { NativeBrowser } from "./browser"
import { acquireLocalFilterWriterArea } from "./starting-owner-area"
import { snapshotStorage } from "./storage-snapshot"

beforeEach(() => {
  mock.restore()
  fakeBrowser.reset()
})
const start = () => snapshotStorage(fakeBrowser as unknown as NativeBrowser)
const areas = ["local", "session"] as const

for (const area of areas) {
  test(`${area}: many reads, of any keys, open the browser's storage once`, async () => {
    await fakeBrowser.storage[area].set({ a: 1, b: { c: [2] } })
    const reads = spyOn(fakeBrowser.storage[area], "get")
    const { native } = start()
    const storage = native.storage[area]
    expect(await Promise.all([storage.get(null), storage.get("a"), storage.get(["b", "missing"]), storage.get()])).toEqual([
      { a: 1, b: { c: [2] } },
      { a: 1 },
      { b: { c: [2] } },
      { a: 1, b: { c: [2] } }
    ])
    expect(reads).toHaveBeenCalledTimes(1)
  })

  test(`${area}: a read after a write, a removal or a clear comes from the browser`, async () => {
    await fakeBrowser.storage[area].set({ a: 1, b: 1 })
    const { native } = start()
    const storage = native.storage[area]
    expect(await storage.get(null)).toEqual({ a: 1, b: 1 })
    await storage.set({ a: 2 })
    expect(await storage.get(null)).toEqual({ a: 2, b: 1 })
    await storage.remove("a")
    expect(await storage.get(null)).toEqual({ b: 1 })
    await storage.clear()
    expect(await storage.get(null)).toEqual({})
  })

  test(`${area}: the key inventory works on the copy and reads the browser after a clear`, async () => {
    await fakeBrowser.storage[area].set({ a: 1, b: 1 })
    const storage: { getKeys?(): Promise<string[]> } & Pick<typeof fakeBrowser.storage.local, "clear"> = start().native.storage[area]
    expect(await storage.getKeys?.()).toEqual(["a", "b"])
    await storage.clear()
    expect(await storage.getKeys?.()).toEqual([])
  })

  test(`${area}: a write the browser refuses or changes shows in the read back`, async () => {
    await fakeBrowser.storage[area].set({ a: 1 })
    const { native } = start()
    const storage = native.storage[area]
    await storage.get(null)
    const set = fakeBrowser.storage[area].set.bind(fakeBrowser.storage[area])
    const write = spyOn(fakeBrowser.storage[area], "set").mockImplementationOnce(async () => {
      throw new Error("quota")
    })
    await expect(storage.set({ a: 2 })).rejects.toThrow("quota")
    expect(await storage.get(null)).toEqual({ a: 1 })
    write.mockImplementationOnce(async () => set({ a: 3 } as never))
    await storage.set({ a: 2 })
    expect(await storage.get(null)).toEqual({ a: 3 })
  })

  test(`${area}: a read that overlaps a write is not kept`, async () => {
    await fakeBrowser.storage[area].set({ a: 1 })
    const { native } = start()
    const storage = native.storage[area]
    const set = fakeBrowser.storage[area].set.bind(fakeBrowser.storage[area])
    let finish = () => {}
    spyOn(fakeBrowser.storage[area], "set").mockImplementationOnce(async items => {
      await new Promise<void>(resolve => (finish = resolve))
      await set(items as never)
    })
    const writing = storage.set({ a: 2 })
    expect(await storage.get("a")).toEqual({ a: 1 })
    finish()
    await writing
    expect(await storage.get("a")).toEqual({ a: 2 })
  })

  test(`${area}: a failed read is asked again`, async () => {
    await fakeBrowser.storage[area].set({ a: 1 })
    const { native } = start()
    spyOn(fakeBrowser.storage[area], "get").mockImplementationOnce(async () => {
      throw new Error("lost")
    })
    await expect(native.storage[area].get(null)).rejects.toThrow("lost")
    expect(await native.storage[area].get(null)).toEqual({ a: 1 })
  })

  test(`${area}: a change made elsewhere is read, and the event for the background's own write reads nothing`, async () => {
    await fakeBrowser.storage[area].set({ a: 1, b: 1 })
    const { native, changed } = start()
    const storage = native.storage[area]
    await storage.set({ a: 2 })
    await storage.get(null)
    const reads = spyOn(fakeBrowser.storage[area], "get")
    changed({ a: { newValue: 2 } }, area)
    await Promise.resolve()
    expect(await storage.get("a")).toEqual({ a: 2 })
    expect(reads).toHaveBeenCalledTimes(0)
    await fakeBrowser.storage[area].set({ a: 3 })
    changed({ a: { newValue: 3 } }, area)
    await Promise.resolve()
    expect(await storage.get("a")).toEqual({ a: 3 })
    await fakeBrowser.storage[area].remove("b")
    changed({ b: {} }, area)
    await Promise.resolve()
    expect(await storage.get(null)).toEqual({ a: 3 })
  })

  test(`${area}: every reader shares one frozen copy`, async () => {
    await fakeBrowser.storage[area].set({ a: { list: [1] } })
    const { native } = start()
    const first = (await native.storage[area].get(null)) as { a: { list: number[] } }
    expect(await native.storage[area].get(null)).toBe(first)
    expect((await native.storage[area].get("a")).a).toBe(first.a)
    expect(() => first.a.list.push(2)).toThrow(TypeError)
  })

  test(`${area}: a record nested deeper than calls can go is read, and its changes too`, async () => {
    const nested = (leaf: number) => {
      let value: unknown = leaf
      for (let level = 0; level < 100_000; level++) value = [value]
      return value
    }
    const leaf = (value: unknown) => {
      while (Array.isArray(value)) value = value[0]
      return value
    }
    // The fake browser copies what it holds with calls, so this one hands out its records as they are.
    let records: Record<string, unknown> = { deep: nested(1), b: 1 }
    const plain = { get: async () => ({ ...records }), set: async (items: Record<string, unknown>) => void (records = { ...records, ...items }) }
    const { native, changed } = snapshotStorage({ storage: { local: plain, session: plain } } as unknown as NativeBrowser)
    const storage = native.storage[area]
    expect(leaf((await storage.get(null)).deep)).toBe(1)
    await storage.set({ b: 2 })
    const after = await storage.get(null)
    expect([leaf(after.deep), after.b]).toEqual([1, 2])
    records = { ...records, deep: nested(3) }
    changed({ deep: { newValue: records.deep } }, area)
    expect(leaf((await storage.get(null)).deep)).toBe(3)
  })

  test(`${area}: a write keeps the other records as the same objects`, async () => {
    await fakeBrowser.storage[area].set({ a: { list: [1] }, b: { list: [1] } })
    const { native } = start()
    const storage = native.storage[area]
    const before = await storage.get(null)
    await storage.set({ a: { list: [2] } })
    const after = await storage.get(null)
    expect(after).toEqual({ a: { list: [2] }, b: { list: [1] } })
    expect(after.b).toBe(before.b)
    await storage.set({ a: { list: [2] } })
    expect(await storage.get(null)).toBe(after)
  })

  test(`${area}: a write goes through beside a change made elsewhere and keeps it`, async () => {
    await fakeBrowser.storage[area].set({ a: 1 })
    const storage = start().native.storage[area]
    await storage.get(null)
    await fakeBrowser.storage[area].set({ elsewhere: 1 })
    await storage.set({ a: 2 })
    expect(await storage.get(null)).toEqual({ a: 2, elsewhere: 1 })
  })

  test(`${area}: a read asked for after a change never joins one that started before it`, async () => {
    await fakeBrowser.storage[area].set({ device: 1 })
    const { native, changed } = start()
    let answer = (_records: object) => {}
    spyOn(fakeBrowser.storage[area], "get").mockImplementationOnce((() => new Promise(resolve => (answer = resolve))) as never)
    const early = native.storage[area].get("device")
    await fakeBrowser.storage[area].remove("device")
    changed({ device: {} }, area)
    expect(await native.storage[area].get("device")).toEqual({})
    answer({ device: 1 })
    expect(await early).toEqual({ device: 1 })
    expect(await native.storage[area].get("device")).toEqual({})
  })
}

test("two snapshots of one browser count as one area for its owner", () => {
  const release = acquireLocalFilterWriterArea(start().native.storage.local)
  expect(() => acquireLocalFilterWriterArea(start().native.storage.local)).toThrow("already owned")
  release()
  acquireLocalFilterWriterArea(start().native.storage.local)()
})
