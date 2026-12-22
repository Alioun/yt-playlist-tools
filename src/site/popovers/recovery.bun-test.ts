import { expect, test } from "bun:test"
import { render, screen } from "@testing-library/svelte"
import userEvent from "@testing-library/user-event"
import { englishI18n } from "../../../tools/fixtures/localization/scripted"
import PickerPanel from "../../ui/picker/PickerPanel.svelte"
import { createPickerText } from "../../ui/picker/text"
import { account, playlist, video, wireView } from "../../../tools/fixtures/tab-view/cases"
import { projectDestination } from "../../background/router/first-run-results"
import type { Site } from "../../shared/contracts"
import type { TabDestinationChange } from "../../shared/contracts/tab-actions"
import type { PlaylistId, ShortcutId } from "../../shared/model"
import { PickerModel } from "../../shared/picker/model.svelte"
import type { TabActions } from "../core/actions"
import { pagePickerSource } from "./source"

const other = "PL_beta" as PlaylistId
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

async function open(site: Site, mode: "choose" | "save" = "choose", shortcut: ShortcutId | null = null, privateWindow = false) {
  const state = {
    contains: false as boolean | null,
    adds: 0,
    undo: 0,
    writes: [] as TabDestinationChange[],
    quickSave: playlist as PlaylistId | null,
    shortcuts: { orig01: playlist } as Record<string, PlaylistId | null>,
    active: true,
    readable: true,
    reject: false,
    watchLater: [] as string[],
    lostWrite: false,
    lostAdd: false,
    missingEntry: false,
    afterWrite: () => {},
    undoFailed: false,
    afterAdd: () => {}
  }
  const rows = () => [{ id: other, title: "Beta", contains: state.contains }, { id: playlist, title: "Alpha", contains: false }]
  const actions = {
    playlists: async (refresh: boolean) => ({ kind: refresh ? "listed" : "cached", listing: { rows: rows(), at: Date.now() } }),
    membership: async () => ({ kind: "read", rows: rows() }),
    destinations: async () => state.readable
      ? { kind: "read", acct: account, live: true, quickSave: state.quickSave, shortcuts: { ...state.shortcuts }, watchLater: state.watchLater }
      : { kind: "unreadable" },
    add: async () => {
      state.adds++
      state.contains = true
      state.afterAdd()
      if (state.lostAdd) return { kind: "unanswered" }
      return { kind: "report", outcomes: { [other]: { kind: "added" } }, undo: state.missingEntry ? null : { kind: "add", id: "exact" } }
    },
    undo: async () => { state.undo++; state.contains = false; return { kind: state.undoFailed ? "failed" : "undone" } },
    destination: async (request: TabDestinationChange) => {
      state.writes.push(request)
      const target = request.destination.kind === "shortcut" ? request.destination.shortcut : null
      const current = target ? state.shortcuts[target] : state.quickSave
      if (request.expected.setup !== "live" || request.expected.playlist !== current) return { kind: "refused", reason: "stale" }
      if (state.reject) return { kind: "refused", reason: "rejected" }
      if (current === request.playlist) return projectDestination({ kind: "setup-destination", acct: account, ...request }, { kind: "unchanged" })
      if (target) state.shortcuts[target] = request.playlist
      else state.quickSave = request.playlist
      state.afterWrite()
      return state.lostWrite ? { kind: "refused", reason: "unavailable" } : { kind: "confirmed", playlist: request.playlist }
    }
  } as unknown as TabActions
  const source = pagePickerSource({ actions, view: wireView(site, true, privateWindow), now: Date.now, live: () => state.active,
    request: { video, anchor: { kind: "window" }, mode: mode === "choose" ? { kind: mode, shortcut } : { kind: mode }, opener: "shortcuts" },
    page: { run: async () => ({ ok: true, data: rows() }) as never } })
  const picker = new PickerModel({ source, site, mode })
  await settle()
  return { picker, state, row: () => picker.rows.find(row => row.id === other) }
}

for (const site of ["www", "music"] as const) {
  test(`${site}: pin then pick confirms the existing destination and saves once`, async () => {
    const { picker, state, row } = await open(site)
    await picker.pin(other)
    expect(state.adds).toBe(0)
    expect(row()).toMatchObject({ pinned: true, check: "off" })
    expect(await picker.tick(other)).toMatchObject({ kind: "picked", save: "added", choice: { ok: true } })
    expect(state.adds).toBe(1)
    expect(row()).toMatchObject({ pinned: true, check: "on" })
  })

  test(`${site}: refreshing a changed pin updates the next pin expectation`, async () => {
    const { picker, state, row } = await open(site)
    await picker.pin(other)
    state.quickSave = playlist
    await picker.refresh()
    expect(row()?.pinned).toBe(false)
    expect(await picker.pin(other)).toEqual({ kind: "pinned" })
    expect(state.quickSave).toBe(other)
    expect(state.adds).toBe(0)
  })

  test(`${site}: refreshing pins preserves an unresolved choice conflict`, async () => {
    const { picker, state, row } = await open(site)
    state.afterAdd = () => { state.quickSave = null }
    await picker.tick(other)
    await picker.refresh()
    await picker.tick(other)
    expect(row()?.status).toMatchObject({ recovery: { kind: "conflict", current: null } })
    expect(state.writes).toEqual([])
    expect(state.adds).toBe(1)
  })

  test(`${site}: a refresh after Undo uses the new destination for a fresh choice`, async () => {
    const { picker, state } = await open(site)
    state.reject = true
    await picker.tick(other)
    expect(await picker.undo(other)).toEqual({ kind: "undone" })
    state.reject = false
    state.quickSave = null
    await picker.refresh()
    expect(await picker.tick(other)).toMatchObject({ choice: { ok: true } })
    expect(state.writes.at(-1)?.expected).toEqual({ setup: "live", playlist: null })
  })

  test(`${site}: a checked playlist changes only the destination`, async () => {
    const { picker, state } = await open(site)
    state.contains = true
    await picker.refresh()
    expect(await picker.tick(other)).toMatchObject({ kind: "picked", save: "already-in", undo: null })
    expect(state.adds).toBe(0)
    expect(state.quickSave).toBe(other)
  })

  test(`${site}: a lost reply after an add never authorizes another add`, async () => {
    const { picker, state, row } = await open(site)
    state.lostAdd = true
    await picker.tick(other)
    expect(row()?.check).toBe("on")
    expect(state.writes).toHaveLength(0)
    await picker.tick(other)
    expect(state.quickSave).toBe(other)
    expect(state.adds).toBe(1)
  })

  test(`${site}: a newer destination survives a stale press and a second edit during the switch`, async () => {
    const { picker, state, row } = await open(site)
    state.afterAdd = () => { state.quickSave = null }
    await picker.tick(other)
    expect(row()).toMatchObject({ check: "on", status: { kind: "unchosen", recovery: { kind: "conflict", current: null } } })
    state.quickSave = playlist
    await picker.tick(other, { kind: "replace", current: null })
    expect(row()?.status).toMatchObject({ recovery: { kind: "conflict", current: playlist } })
    expect(state.writes).toEqual([])
    await picker.tick(other, { kind: "replace", current: playlist })
    expect(state.writes).toMatchObject([{ playlist: other, expected: { setup: "live", playlist } }])
    expect(state.adds).toBe(1)
  })

  test(`${site}: a rejected write retries only the choice and keeps the safe Undo after a failed pin`, async () => {
    const { picker, state, row } = await open(site)
    state.reject = true
    await picker.tick(other)
    await picker.pin(other)
    expect(row()).toMatchObject({ check: "on", status: { kind: "unchosen", undo: "offered" } })
    expect(await picker.undo(other)).toEqual({ kind: "undone" })
    expect(row()).toMatchObject({ check: "off", status: { kind: "removed" } })
    expect(state.undo).toBe(1)
    expect(state.quickSave).toBe(playlist)
    state.missingEntry = true
    await picker.tick(other)
    expect(row()).toMatchObject({ check: "on", status: { kind: "unchosen", undo: "none" } })
    state.reject = false
    await picker.tick(other)
    expect(state.quickSave).toBe(other)
    expect(state.adds).toBe(2)
  })

  test(`${site}: lost settings reply checks the exact shortcut and a pin does not confirm it`, async () => {
    const { picker, state } = await open(site, "choose", "orig01" as ShortcutId)
    await picker.pin(other)
    state.lostWrite = true
    expect(await picker.tick(other)).toMatchObject({ kind: "picked", choice: { ok: true } })
    expect(state.writes).toHaveLength(2)
    expect(state.shortcuts.orig01).toBe(other)
    expect(state.adds).toBe(1)
  })

  test(`${site}: a one-off add with a lost reply reports only verified membership`, async () => {
    const { picker, state, row } = await open(site, "save")
    state.lostAdd = true
    expect(await picker.tick(other)).toEqual({ kind: "present" })
    expect(row()).toMatchObject({ check: "on", status: { kind: "present" } })
    expect(state.writes).toEqual([])
    expect(state.adds).toBe(1)
  })

  test(`${site}: a lost settings reply waits for a verified match without another write`, async () => {
    const { picker, state, row } = await open(site)
    state.lostWrite = true
    state.afterWrite = () => { state.readable = false }
    await picker.tick(other)
    expect(row()?.status).toMatchObject({ recovery: { kind: "unreadable" } })
    state.readable = true
    expect(await picker.tick(other)).toMatchObject({ choice: { ok: true } })
    expect(state.writes).toHaveLength(1)
    expect(state.adds).toBe(1)
  })

  test(`${site}: failed Undo rechecks an absent item and never repeats removal`, async () => {
    const { picker, state, row } = await open(site)
    state.reject = true
    state.undoFailed = true
    await picker.tick(other)
    expect(await picker.undo(other)).toEqual({ kind: "failed" })
    expect(row()).toMatchObject({ check: "off", status: { kind: "remove-failed" } })
    await picker.undo(other)
    expect(state.undo).toBe(1)
    expect(state.writes).toHaveLength(1)
  })

  test(`${site}: loss of account authority during a settings write discards the reply`, async () => {
    const { picker, state } = await open(site)
    state.afterWrite = () => { state.active = false }
    expect(await picker.tick(other)).toMatchObject({ choice: { skipped: "unauthorized" }, undo: null })
    expect(picker.closed).toBe(true)
    expect(state.undo).toBe(0)
  })

  test(`${site}: switching from a Watch Later default compares the empty account assignment`, async () => {
    const { picker, state } = await open(site, "choose", "orig01" as ShortcutId)
    state.shortcuts.orig01 = null
    state.watchLater = ["orig01"]
    await picker.refresh()
    expect(await picker.tick(other)).toMatchObject({ choice: { ok: true } })
    expect(state.writes).toMatchObject([{ expected: { setup: "live", playlist: null } }])
    expect(state.shortcuts).toEqual({ orig01: other })
  })

  test(`${site}: a deleted shortcut cannot be recreated`, async () => {
    const { picker, state, row } = await open(site, "choose", "orig01" as ShortcutId)
    state.afterAdd = () => { delete state.shortcuts.orig01 }
    await picker.tick(other)
    expect(row()?.status).toMatchObject({ recovery: { kind: "deleted" } })
    await picker.tick(other)
    expect(state.writes).toEqual([])
  })

  test(`${site}: an unreadable choice offers a read before a separate write`, async () => {
    const { picker, state, row } = await open(site)
    state.readable = false
    await picker.tick(other)
    expect(row()?.status).toMatchObject({ recovery: { kind: "unreadable" } })
    state.readable = true
    await picker.tick(other)
    expect(state.writes).toEqual([])
    expect(row()?.status).toMatchObject({ recovery: { kind: "retry", current: playlist } })
    await picker.tick(other)
    expect(state.writes).toHaveLength(1)
    expect(state.adds).toBe(1)
  })

  test(`${site}: an unknown add result blocks repeats until absence is confirmed`, async () => {
    const { picker, state, row } = await open(site, "save")
    state.lostAdd = true
    state.afterAdd = () => { state.contains = null }
    await picker.tick(other)
    await picker.tick(other)
    expect(row()?.check).toBe("unknown")
    state.contains = false
    await picker.refresh()
    expect(state.adds).toBe(1)
    state.lostAdd = false
    await Promise.all([picker.tick(other), picker.tick(other)])
    expect(state.adds).toBe(2)
    expect(state.writes).toEqual([])
  })

  test(`${site}: losing account authority while saving stops the choice and Undo`, async () => {
    const { picker, state } = await open(site)
    state.afterAdd = () => { state.active = false }
    expect(await picker.tick(other)).toMatchObject({ choice: { skipped: "unauthorized" }, undo: null })
    expect(await picker.undo(other)).toEqual({ kind: "closed" })
    expect(state.writes).toEqual([])
    expect(state.undo).toBe(0)
  })

  test(`${site}: the picker names a conflict and switches only on the explicit button`, async () => {
    const { picker, state } = await open(site, "choose", "orig01" as ShortcutId)
    state.afterAdd = () => { state.shortcuts.orig01 = null }
    const user = userEvent.setup()
    render(PickerPanel, { picker, text: createPickerText(englishI18n()), platform: "linux", purpose: { kind: "shortcut" }, onoutcome() {}, onrequestclose() {} })
    const row = screen.getByRole("checkbox", { name: "Beta" })
    await user.click(row)
    expect(row).toHaveAttribute("aria-checked", "true")
    expect(row).toHaveAccessibleDescription(/Saved this (song|video) to Beta.*Alpha has no playlist/)
    await user.click(row)
    expect(state.writes).toEqual([])
    await user.click(screen.getByRole("button", { name: "Use Beta instead" }))
    expect(state.shortcuts.orig01).toBe(other)
    expect(state.adds).toBe(1)
  })

  test(`${site}: private saves show membership and skip the setting`, async () => {
    const { picker, state, row } = await open(site, "choose", null, true)
    expect(picker.pins).toBe("private")
    expect(await picker.tick(other)).toMatchObject({ choice: { skipped: "private" } })
    expect(row()?.check).toBe("on")
    expect(state.writes).toEqual([])
  })
}
