import { expect, test } from "bun:test"
import type { UiRequester } from "../adapters/ui-requester"
import { popupRecovery } from "./popup-recovery"

for (const site of ["www", "music"] as const) {
  const ui = {
    ui: { kind: "ui", page: "popup" },
    requester: { windowId: 3, incognito: false, activeTabId: 4 },
    principal: "popup"
  } as unknown as UiRequester
  const tab = { tabId: 4, site, windowId: 3, incognito: false, active: true, discarded: false, frozen: false, lastAccessed: 0 }
  const request = (action: "retry" | "reload" | "check") => ({ action, site, tabId: 4, until: Date.now() + 2000 })

  test(`${site}: only an explicit reload after a failed retry can reload the same tab once`, async () => {
    const reloads: number[] = []
    const recover = popupRecovery({
      registrar: { recover: async () => false },
      consented: () => true,
      tab: async () => ({ kind: "tab", tab }),
      reload: async id => {
        reloads.push(id)
      }
    })
    await recover(ui, request("check"))
    await recover(ui, request("reload"))
    expect(reloads).toEqual([])
    await recover(ui, request("retry"))
    expect(reloads).toEqual([])
    await recover(ui, request("reload"))
    await recover(ui, request("reload"))
    expect(reloads).toEqual([4])
  })

  test(`${site}: skip a stale, ineligible or switched tab and never infer file presence from a timeout`, async () => {
    let calls = 0,
      consent = true
    let current = tab
    const recover = popupRecovery({
      registrar: {
        recover: async () => {
          calls++
          throw Error("timeout")
        }
      },
      consented: () => consent,
      tab: async () => ({ kind: "tab", tab: current }),
      reload: async () => {
        calls++
      }
    })
    expect(await recover(ui, request("retry"))).toMatchObject({ kind: "unverified", step: "unknown" })
    for (const change of [{ active: false }, { windowId: 5 }, { incognito: true }, { frozen: true }, { discarded: true }, { tabId: 8 }]) {
      current = { ...tab, ...change }
      await recover(ui, request("reload"))
      await recover(ui, request("retry"))
    }
    current = tab
    await recover(ui, { ...request("check"), until: 0 })
    consent = false
    await recover(ui, request("retry"))
    expect(calls).toBe(1)
  })
}

test("only fixed normal-window outcomes reach local diagnostics", async () => {
  const observations: unknown[] = []
  for (const incognito of [true, false]) {
    const ui = { ui: { page: "popup" }, requester: { windowId: 3, incognito, activeTabId: 4 }, principal: "popup" } as unknown as UiRequester
    const recover = popupRecovery({
      registrar: {
        recover: async (_id, _site, _until, checking) => {
          checking?.("files")
          throw Error("not for diagnostics")
        }
      },
      consented: () => true,
      tab: async () => ({ kind: "tab", tab: { tabId: 4, site: "music", windowId: 3, incognito, active: true, discarded: false, frozen: false, lastAccessed: 0 } }),
      reload: async () => {},
      record: value => observations.push(value)
    })
    await recover(ui, { action: "check", until: Date.now() + 2000 })
  }
  expect(observations).toEqual([{ site: "music", outcome: "files" }])
})
