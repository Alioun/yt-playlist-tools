import type { ChangeResult, JobOf, SetVideoId } from "../../shared/contracts"
import type { DestinationAnswer, SetupDestination } from "../../shared/contracts/first-run"
import type { TabView } from "../../shared/contracts/tab-view"
import type { TabDeviceChange, UndoHandle } from "../../shared/contracts/tab-actions"
import type { Key, PlaylistId } from "../../shared/model"
import type { AddAnswer, ChoiceAction, ChoiceResult, Choices, ItemPort, Mark, PickerSource, Undo } from "../../shared/picker/source"
import type { TabActions } from "../core/actions"
import type { PageLink } from "../core/page-link"
import type { OpenPicker } from "./types"

export type PageSourceDeps = {
  readonly actions: TabActions
  readonly page: Pick<PageLink, "run">
  readonly view: TabView
  readonly request: OpenPicker
  now(): number
  /** Consent stands and the tab is still on this account (R173). */
  live(): boolean
}

function changeResult(answer: DestinationAnswer): ChangeResult {
  if (answer.kind === "confirmed") return { ok: true }
  return { refused: answer.reason === "private" || answer.reason === "sync-full" || answer.reason === "update-needed" ? answer.reason : "invalid" }
}

/**
 * The in-page picker's `PickerSource` (UI-PICK-01): membership through this tab's gateway, every write through
 * the background's add flow and store, and the account's facts from this tab's view (ARC-MSG-05).
 */
export function pagePickerSource(deps: PageSourceDeps): PickerSource<ItemPort> & { release(): void } {
  const { actions, page, view, request } = deps
  const { site } = view
  const setup = view.setup?.kind === "live" ? view.setup.setup : null
  const acct = view.signedIn ? view.acct : null
  const shortcut = request.mode.kind === "choose" ? request.mode.shortcut : null
  // YouTube Music's one-click Save has its own playlist, separate from YouTube's thumbnail quick-save (YM-ACC-2).
  const quickSaveDestination: SetupDestination = { kind: site === "music" ? "music-save" : "quick-save" }
  const destination: SetupDestination = shortcut ? { kind: "shortcut", shortcut } : quickSaveDestination
  let quickSave = ((site === "music" ? setup?.musicSave : setup?.quickSave) ?? null) as PlaylistId | null
  let current: PlaylistId | null = (shortcut ? setup?.targets[shortcut] as PlaylistId | undefined : quickSave) ?? null
  let reading = 0
  let released = false
  const ticks = new Map<PlaylistId, UndoHandle>()
  // Every handle this open received, so they can all go once nothing can use them (06 §6.8.2).
  const handles = new Map<string, UndoHandle>()
  function held(handle: UndoHandle | null) {
    if (handle && released) actions.release(handle)
    else if (handle) handles.set(`${handle.kind}:${handle.id}`, handle)
    return handle
  }
  const via = request.mode.kind === "save" ? "picker" : shortcut ? "choose-shortcut" : "choose-quick-save"

  function undoOf(handle: UndoHandle | null): Undo {
    return async () => {
      if (!handle || !deps.live()) return { kind: "failed" }
      const answer = await actions.undo(handle)
      return { kind: answer.kind === "undone" ? "undone" : "failed" }
    }
  }
  async function saveDevice(change: TabDeviceChange): Promise<ChangeResult> {
    const answer = await actions.device(change)
    return answer.kind === "confirmed" ? { ok: true } : { refused: answer.reason === "private" ? "private" : "invalid" }
  }
  async function readChoices(): Promise<(Choices & { live: boolean; assignment: PlaylistId | null }) | null> {
    if (!deps.live()) return null
    const read = await actions.destinations()
    if (read.kind !== "read" || read.acct !== acct || !deps.live()) return null
    const targetOf = (id: string) => Object.hasOwn(read.shortcuts, id)
      ? read.shortcuts[id] ?? (read.watchLater.includes(id) ? "WL" as PlaylistId : null)
      : undefined
    const chosen = shortcut ? targetOf(shortcut) : read.quickSave
    const assignment = shortcut ? read.shortcuts[shortcut] ?? null : null
    const keys = new Map<PlaylistId, Key>()
    if (shortcuts?.id === "shortcuts") {
      for (const entry of shortcuts.options.list) {
        const target = targetOf(entry.id)
        if (entry.key && target && !keys.has(target)) keys.set(target, structuredClone(entry.key) as Key)
      }
    }
    return { quickSave: read.quickSave, chosen, expected: current, keys, live: read.live, assignment }
  }
  async function set(kind: SetupDestination, playlist: PlaylistId | null, previous: PlaylistId | null, action?: ChoiceAction): Promise<ChoiceResult> {
    reading++
    const expected = action?.kind === "replace" ? action.current : previous
    if (action?.kind === "replace") current = expected
    const field = (facts: Choices) => kind.kind === "shortcut" ? facts.chosen : facts.quickSave
    const check = (facts: Awaited<ReturnType<typeof readChoices>>, reason: ChangeResult): ChoiceResult => {
      if (!facts) return { refused: "invalid", facts, recovery: { kind: "unreadable" } }
      const value = field(facts)
      if (value === undefined) return { refused: "invalid", facts, recovery: { kind: "deleted" } }
      if (value === playlist) {
        return { ok: true }
      }
      return { refused: "refused" in reason ? reason.refused : "invalid", facts, recovery: { kind: value === expected ? "retry" : "conflict", current: value } }
    }
    const before = await readChoices()
    const result = check(before, { refused: "invalid" })
    if (!before || "ok" in result || result.recovery?.kind !== "retry" || action?.kind === "verify" || !deps.live()) return result
    const answer = await actions.destination({ destination: kind, playlist,
      expected: before.live ? { setup: "live", playlist: kind.kind === "shortcut" ? before.assignment : expected } : { setup: "none" } })
    if (answer.kind === "confirmed" && answer.playlist === playlist && deps.live()) {
      return { ok: true }
    }
    return check(await readChoices(), changeResult(answer))
  }
  const item: ItemPort = {
    async membership() {
      if (acct === null || !deps.live()) return { kind: "unreadable" }
      if (site === "music") {
        const answer = await actions.membership(request.video)
        return answer.kind === "read" ? answer : { kind: "unreadable" }
      }
      const answer = await page.run<JobOf<"membership">>({ job: { kind: "membership", videoId: request.video }, acct })
      return answer.ok ? { kind: "read", rows: answer.data } : { kind: "unreadable" }
    },
    ...(site === "music" && acct !== null && { checks: async need => deps.live() ? actions.membership(request.video, { need }) : { kind: "unreadable" as const } }),
    async add(id): Promise<AddAnswer> {
      if (request.mode.kind === "choose") reading++
      if (!deps.live()) return { kind: "failed" }
      const report = await actions.add({ site, video: request.video, via, opener: request.opener, playlist: id, ...(request.title ? { title: request.title } : {}) })
      if (report.kind !== "report") return { kind: "unconfirmed" }
      const outcome = report.outcomes[id]
      if (outcome?.kind === "already-in") return { kind: "already-in" }
      if (outcome?.kind !== "added") return { kind: "unconfirmed" }
      if (!report.undo) return { kind: "added", entry: null, undo: null }
      ticks.set(id, report.undo)
      held(report.undo)
      // The model hands this entry back to `remove`; the add's handle is what names that exact entry for AddFlow.
      return { kind: "added", entry: report.undo.id as SetVideoId, undo: undoOf(report.undo) }
    },
    async remove(id) {
      const report = await actions.remove({ site, video: request.video, playlist: id, opener: request.opener, tick: ticks.get(id) ?? null })
      if (report.kind !== "removed") return { kind: "failed" }
      ticks.delete(id)
      return { kind: "removed", undo: undoOf(held(report.undo)) }
    },
    async create(playlist) {
      if (request.mode.kind === "choose") reading++
      const answer = await actions.create({ title: playlist.title, privacy: playlist.privacy, video: request.video })
      return answer.kind === "created" ? { kind: "created", id: answer.id, undo: null } : answer
    }
  }
  const keys = new Map<PlaylistId, Key>()
  // A Music tab view lists Playlist shortcuts only while "Also on YouTube Music" is on, so its keys are live here (YM-PICK-4).
  const shortcuts = view.features.find(feature => feature.id === "shortcuts")
  if (shortcuts?.id === "shortcuts") {
    for (const entry of shortcuts.options.list) {
      const target = setup?.targets[entry.id] ?? (entry.watchLaterOnEveryAccount ? "WL" : null)
      if (entry.key && target && !keys.has(target as PlaylistId)) keys.set(target as PlaylistId, structuredClone(entry.key) as Key)
    }
  }
  const marks = new Map<PlaylistId, Mark>(Object.entries(setup?.marks ?? {}).map(([id, mark]) => [id as PlaylistId, mark]))
  const label = setup?.label
  return {
    item,
    private: view.private,
    tab: true,
    creation: acct === null ? "signedOut" : label && !label.handle ? "noChannel" : "available",
    sortAZ: view.pickerSortAZ,
    privacy: view.newPlaylistVisibility ?? null,
    quickSave,
    ...(shortcut && shortcuts?.id === "shortcuts" && { shortcutName: shortcuts.options.list.find(entry => entry.id === shortcut)?.label ?? "" }),
    chosen: request.mode.kind === "choose" && current ? [current] : [],
    keys,
    marks,
    authorized: () => deps.live(),
    now: () => deps.now(),
    async cachedList() {
      const answer = await actions.playlists(false)
      return answer.kind === "cached" || answer.kind === "listed" ? answer.listing : null
    },
    async freshList() {
      const answer = await actions.playlists(true)
      if (answer.kind === "listed") return { kind: "listed", listing: answer.listing }
      return { kind: answer.kind === "noTab" ? "noTab" : "failed" }
    },
    async create(playlist) {
      const answer = await actions.create({ title: playlist.title, privacy: playlist.privacy, video: null })
      return answer.kind === "created" ? { kind: "created", id: answer.id, undo: null } : answer
    },
    async readChoices(preserveChoice) {
      const seq = ++reading
      const facts = await readChoices()
      if (facts && seq === reading) {
        quickSave = facts.quickSave
        if (!preserveChoice) current = facts.chosen ?? null
      }
      return facts
    },
    async pin(id) {
      const result = await set(quickSaveDestination, id, quickSave)
      if ("ok" in result) { quickSave = id; if (!shortcut) current = id }
      return result
    },
    async choose(id, on, action) {
      const next = on ? id : null
      const result = await set(destination, next, current, action)
      if ("ok" in result) { current = next; if (!shortcut) quickSave = next }
      return result
    },
    saveSortAZ: on => saveDevice({ field: "pickerSortAZ", value: on }),
    savePrivacy: privacy => saveDevice({ field: "newPlaylistVisibility", value: privacy }),
    release() {
      released = true
      for (const handle of handles.values()) actions.release(handle)
      handles.clear()
    }
  }
}
