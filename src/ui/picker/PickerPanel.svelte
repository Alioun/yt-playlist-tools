<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte"
  import { on } from "svelte/events"
  import type { PickerRow, SettingOutcome, TickOutcome, UntickOutcome } from "../../shared/picker/model.svelte"
  import type { ChoiceAction } from "../../shared/picker/source"
  import type { PlaylistId } from "../../shared/model"
  import type { PickerPanelProps, PickerEvent } from "./types"
  import Button from "../components/Button.svelte"
  import Glyph from "../components/Glyph.svelte"
  import { refreshGlyph } from "../components/glyphs"
  import Switch from "../components/Switch.svelte"
  import PlaylistRow from "./PlaylistRow.svelte"
  import NewPlaylist from "./NewPlaylist.svelte"
  import PickerIcon from "./PickerIcon.svelte"

  let { picker, text, purpose, platform, watchLaterEveryAccount = false, onoutcome, onpending, onrequestclose, onhelp }: PickerPanelProps = $props()
  const uid = $props.id()
  let root: HTMLElement | undefined = $state()
  let search: HTMLInputElement | undefined = $state()
  let heldChecks = $state.raw<ReadonlyMap<PlaylistId, PickerRow["check"]>>(new Map())
  let results = $state.raw<ReadonlyMap<PlaylistId, string>>(new Map())
  let refreshFailed = $state(false)
  let sortPending = $state(false)
  let sortBefore = $state(false)
  let sortOutcome: SettingOutcome | null = $state.raw(null)
  let focusedRow: string | null = $state(null)
  let mounted = true
  const heading = $derived(text.heading(purpose, picker.site))
  const membershipLines = $derived.by((): string[] => {
    if (!picker.list.refreshable) return [picker.list.at === null ? text.label("noSavedList") : text.savedList(picker.list.at)]
    const status = picker.membership
    const known = (count: number) => heldChecks.size > 0 ? text.label("busy") : text.known(count)
    switch (status.kind) {
      case "checking": return [text.checking(picker.site)]
      case "unreadable": return [picker.needsYouTube ? text.label("needsYouTube") : text.unreadable(picker.site)]
      case "known": return [known(status.count)]
      case "partial": return [
        ...(status.checked > 0 ? [known(status.count)] : []),
        status.reason === "noYouTubeTab" ? text.label("needsYouTube") : status.checked === 0 ? text.unreadable(picker.site) : text.unchecked(status.unchecked)
      ]
      case "none": return []
    }
  })

  onMount(() => { search?.focus({ preventScroll: true }) })
  onDestroy(() => { mounted = false })

  $effect(() => {
    const ids = picker.rows.map(row => row.id)
    if (focusedRow === null) return
    const index = ids.findIndex(id => id === focusedRow)
    if (index < 0) focusedRow = null
    void tick().then(() => {
      if (mounted && (!document.activeElement || document.activeElement === document.body)) focusRow(index < 0 ? 0 : index)
    })
  })

  function emit(event: PickerEvent) { if (mounted) onoutcome(event) }
  function observe(event: Promise<PickerEvent>) { onpending?.(event) }
  function hold(row: PickerRow) {
    heldChecks = new Map(heldChecks).set(row.id, row.check)
    const next = new Map(results)
    next.delete(row.id)
    results = next
  }
  function release(id: PlaylistId) {
    const next = new Map(heldChecks)
    next.delete(id)
    heldChecks = next
  }
  // A tick refused in a private window is about the choice. The creation copy is about the form below.
  function explain(id: PlaylistId, outcome: TickOutcome | UntickOutcome) {
    if (outcome.kind !== "unavailable" || outcome.reason === "mode") return
    results = new Map(results).set(id, outcome.reason === "private" ? text.refusal.private : text.unavailable[outcome.reason])
  }
  async function activate(row: PickerRow, action?: ChoiceAction | "retry") {
    if (row.busy || picker.closed || heldChecks.has(row.id)) return
    hold(row)
    const removing = action === undefined && picker.mode !== "choose" && row.check === "on"
    if (removing) {
      const answer = picker.untick(row.id)
      observe(answer.then(outcome => ({ kind: "untick", id: row.id, outcome })))
      const outcome = await answer
      if (!mounted) return
      release(row.id)
      explain(row.id, outcome)
      emit({ kind: "untick", id: row.id, outcome })
    } else {
      const answer = picker.tick(row.id, action === "retry" ? undefined : action)
      observe(answer.then(outcome => ({ kind: "tick", id: row.id, outcome })))
      const outcome = await answer
      if (!mounted) return
      release(row.id)
      if (outcome.kind === "picked" && "skipped" in outcome.choice && outcome.choice.skipped === "private") results = new Map(results).set(row.id, text.label("pickedPrivate"))
      explain(row.id, outcome)
      emit({ kind: "tick", id: row.id, outcome })
    }
  }
  async function removeChoice(row: PickerRow) {
    if (row.busy || picker.closed || heldChecks.has(row.id)) return
    hold(row)
    const answer = picker.untick(row.id)
    observe(answer.then(outcome => ({ kind: "untick", id: row.id, outcome })))
    const outcome = await answer
    if (!mounted) return
    release(row.id)
    explain(row.id, outcome)
    emit({ kind: "untick", id: row.id, outcome })
  }
  async function undo(row: PickerRow) {
    if (row.busy || picker.closed) return
    const next = new Map(results)
    next.delete(row.id)
    results = next
    const answer = picker.undo(row.id)
    observe(answer.then(outcome => ({ kind: "undo", id: row.id, outcome })))
    const outcome = await answer
    emit({ kind: "undo", id: row.id, outcome })
  }
  async function pin(row: PickerRow) {
    if (row.busy || picker.closed) return
    const answer = picker.pin(row.id)
    observe(answer.then(outcome => ({ kind: "pin", id: row.id, outcome })))
    const outcome = await answer
    if (outcome.kind === "refused" && row.status.kind === "unchosen") results = new Map(results).set(row.id, text.refusal[outcome.reason])
    else if (results.has(row.id)) {
      const next = new Map(results)
      next.delete(row.id)
      results = next
    }
    emit({ kind: "pin", id: row.id, outcome })
  }
  async function refresh() {
    if (picker.list.refreshing || !picker.list.refreshable || picker.closed) return
    refreshFailed = false
    const answer = picker.refresh()
    observe(answer.then(outcome => ({ kind: "refresh", outcome })))
    const outcome = await answer
    if (!mounted) return
    refreshFailed = outcome.kind === "failed"
    emit({ kind: "refresh", outcome })
  }
  async function sort(next: boolean) {
    if (sortPending || picker.closed) return
    sortBefore = picker.sortAZ
    sortPending = true
    sortOutcome = null
    const answer = picker.setSortAZ(next)
    observe(answer.then(outcome => ({ kind: "sort", outcome })))
    const outcome = await answer
    if (!mounted) return
    sortPending = false
    sortOutcome = outcome
    emit({ kind: "sort", outcome })
  }
  function rowControls(): HTMLButtonElement[] {
    return [...(root?.querySelectorAll<HTMLButtonElement>("button[data-picker-row]") ?? [])]
  }
  function focusRow(index: number) {
    const rows = rowControls()
    const row = rows[Math.min(Math.max(0, index), rows.length - 1)]
    if (row) { row.focus({ preventScroll: true }); row.scrollIntoView?.({ block: "nearest" }) }
    else search?.focus({ preventScroll: true })
  }
  function keydown(event: KeyboardEvent) {
      event.stopPropagation()
      if (event.isComposing) return
      if (event.key === "Escape") {
        event.preventDefault()
        onrequestclose({ reason: "escape" })
        return
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.target === search) {
        if (event.key === "ArrowDown") { event.preventDefault(); focusRow(0) }
        else if (event.key === "Enter") {
          event.preventDefault()
          const first = picker.rows[0]
          if (!event.repeat && first) void activate(first)
        }
        return
      }
      const rows = rowControls()
      const index = rows.findIndex(row => row === event.target)
      if (index < 0) return
      if (event.key === "ArrowDown") { event.preventDefault(); focusRow(index + 1) }
      else if (event.key === "ArrowUp") { event.preventDefault(); focusRow(index - 1) }
      else if (event.key === "Home") { event.preventDefault(); focusRow(0) }
      else if (event.key === "End") { event.preventDefault(); focusRow(rows.length - 1) }
  }
  function keyboard(node: HTMLElement) {
    const offKeydown = on(node, "keydown", keydown)
    function keyup(event: KeyboardEvent) { event.stopPropagation() }
    function focusin(event: FocusEvent) {
      focusedRow = event.target instanceof HTMLElement ? event.target.getAttribute("data-picker-row") : null
    }
    node.addEventListener("keyup", keyup)
    node.addEventListener("focusin", focusin)
    return { destroy() { offKeydown(); node.removeEventListener("keyup", keyup); node.removeEventListener("focusin", focusin) } }
  }
</script>

<section bind:this={root} use:keyboard class="picker-panel" aria-labelledby="{uid}-heading" data-picker-mode={picker.mode}>
  <header class="picker-header">
    <div class="heading-row">
      <h2 id="{uid}-heading">{heading.title}</h2>
      <div class="tools">
        <Button variant="ghost" size="sm" pending={picker.list.refreshing} disabled={!picker.list.refreshable || picker.closed} onclick={refresh} aria-label={text.label("refresh")} aria-describedby={!picker.list.refreshable ? `${uid}-no-tab` : undefined}><Glyph glyph={refreshGlyph} /></Button>
        <!-- The visible words toggle the switch too. The switch keeps its own aria-label. -->
        <label class="sort">{text.label("sort")}<Switch checked={sortPending ? sortBefore : picker.sortAZ} onchange={sort} label={text.label("sort")} describedby="{uid}-sort-status" disabled={picker.closed} /></label>
      </div>
      <div class="close"><Button variant="ghost" size="sm" onclick={() => onrequestclose({ reason: "button" })} aria-label={text.label("close")}><PickerIcon name="close" /></Button></div>
      {#if heading.subtitle}<p class="subtitle">{heading.subtitle}</p>{/if}
    </div>
    <p id="{uid}-sort-status" class="status sort-status" class:empty={!sortPending && sortOutcome?.kind !== "refused"} aria-live="polite">{sortPending ? text.label("sortPending") : sortOutcome?.kind === "refused" ? text.label("sortRefused") : ""}</p>
    <label class="search"><PickerIcon name="search" /><input bind:this={search} data-picker-search aria-label={text.label("search")} placeholder={text.label("search")} type="search" bind:value={picker.query} /></label>
    {#each membershipLines as line}<p class="status" aria-live="polite">{line}</p>{/each}
    {#if !picker.list.refreshable}<p id="{uid}-no-tab" class="status">{text.label("noTab")}</p>{/if}
    {#if refreshFailed}<p class="error" role="status">{text.label("refreshFailed")}</p>{/if}
  </header>
  <div class="rows">
    {#if picker.rows.length === 0}
      <p class="empty" role="status">{picker.query.trim() ? text.label("emptySearch") : picker.list.refreshing ? text.label("loadingList") : picker.list.known ? text.label("emptyList") : text.label("listUnavailable")}</p>
    {/if}
    <ul aria-label={text.label("listLabel")}>
      {#each picker.rows as row (row.id)}
        <PlaylistRow {picker} {row} {text} {platform} everyAccount={watchLaterEveryAccount} check={picker.mode === "choose" && row.check === "on" ? "on" : heldChecks.get(row.id) ?? row.check} result={results.get(row.id) ?? null} onactivate={action => activate(row, action)} onrefresh={refresh} onpin={() => pin(row)} onremove={() => removeChoice(row)} onundo={() => undo(row)} />
      {/each}
    </ul>
  </div>
  <NewPlaylist {picker} {text} {onhelp} onpending={answer => observe(answer.then(outcome => ({ kind: "create", outcome })))} onoutcome={outcome => emit({ kind: "create", outcome })} />
</section>

<style>
  .picker-panel { display: flex; container: picker / inline-size; flex-direction: column; width: 100%; min-width: 0; max-height: inherit; overflow-y: auto; overscroll-behavior: contain; color: var(--foreground); background: var(--card); font-family: var(--font-sans); font-size: 16px; }
  .picker-header { padding: 16px 16px 8px; flex-shrink: 0; }
  /* ↻ and Sort A–Z share the title row (UI-PICK-03, UI-PICK-14). Under 360 px, YouTube's 320 px picker, they take their own row. */
  .heading-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; grid-template-areas: "title tools close" "sub sub sub"; align-items: center; column-gap: 4px; }
  h2 { grid-area: title; align-self: start; margin: 0; padding-top: 3px; font-size: 16px; font-weight: 650; line-height: 22px; overflow-wrap: anywhere; }
  .tools { grid-area: tools; align-self: start; display: flex; align-items: center; gap: 4px; }
  .close { grid-area: close; align-self: start; }
  .sort { display: flex; align-items: center; gap: 8px; padding-inline: 4px; color: var(--muted-foreground); font-size: 12px; white-space: nowrap; cursor: pointer; }
  .subtitle { grid-area: sub; margin: 4px 0 0; color: var(--muted-foreground); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
  @container picker (max-width: 359px) {
    .heading-row { grid-template-areas: "title title close" "sub sub sub" "tools tools tools"; }
    .tools { justify-self: end; margin-top: 4px; }
  }
  .sort-status { text-align: end; }
  .search { display: flex; margin-top: 12px; align-items: center; gap: 8px; min-height: 36px; border: 1px solid var(--input); border-radius: calc(var(--radius) - 2px); padding: 6px 10px; color: var(--muted-foreground); background: var(--background); transition: border-color .15s, box-shadow .15s; }
  .search:focus-within { border-color: var(--ring); box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 40%, transparent); }
  input { width: 100%; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--foreground); font: inherit; font-size: 14px; outline: none; }
  input::placeholder { color: var(--muted-foreground); }
  .status, .error { margin: 4px 0 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
  .status { color: var(--muted-foreground); }
  .status.empty { display: none; }
  .error { color: var(--destructive); }
  .rows { overflow-y: auto; overscroll-behavior: contain; min-height: 0; padding: 0 8px 8px; flex: 1; }
  ul { list-style: none; margin: 0; padding: 0; }
  .empty { margin: 12px 8px 16px; color: var(--muted-foreground); font-size: 14px; line-height: 1.5; }
</style>
