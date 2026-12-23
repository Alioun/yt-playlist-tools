import { expect, test } from "bun:test"
import { ManualClock, deferred } from "../../../tools/fixtures/page-link/support"
import { settle } from "../../../tools/fixtures/extlink/harness"
import { returnChecks } from "./recovery"

for (const site of ["www", "music"] as const) {
  test(`${site}: ten healthy returns stay local and a lost reply gets two bounded attempts`, async () => {
    const clock = new ManualClock()
    const reply = deferred<boolean>()
    let ready = true, wakes = 0, cancelled = 0
    const check = returnChecks({
      deadline: clock.after.bind(clock),
      eligible: () => true,
      ready: () => ready,
      attempt: () => { wakes++; return reply.promise },
      cancel: () => { cancelled++ }
    })
    for (let i = 0; i < 10; i++) await check.start()
    expect(wakes).toBe(0)
    ready = false
    const pending = check.start()
    void check.start()
    clock.advance(1999)
    expect(cancelled).toBe(0)
    clock.advance(1)
    await settle()
    expect(cancelled).toBe(1)
    void check.start()
    clock.advance(999)
    expect(wakes).toBe(1)
    clock.advance(1)
    await settle()
    expect(wakes).toBe(2)
    clock.advance(2000)
    expect(await pending).toBe(false)
    clock.advance(30_000)
    expect(wakes).toBe(2)
    expect(clock.count).toBe(0)
    reply.resolve(true)
  })
}

test("a push or navigation cancels a scheduled recheck", async () => {
  for (const pushed of [false, true]) {
    const clock = new ManualClock()
    let ready = false, calls = 0
    const check = returnChecks({ deadline: clock.after.bind(clock), eligible: () => true, ready: () => ready,
      attempt: async () => { calls++; return false }, cancel() {} })
    const pending = check.start()
    await settle()
    if (pushed) ready = true
    else check.stop()
    clock.advance(1000)
    expect(await pending).toBe(pushed)
    expect(calls).toBe(1)
    expect(clock.count).toBe(0)
  }
})
