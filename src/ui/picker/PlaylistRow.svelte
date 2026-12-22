<script lang="ts">
  import { display } from "../../shared/keys"
  import type { Platform } from "../../shared/keys"
  import type { PickerModel, PickerRow } from "../../shared/picker/model.svelte"
  import type { ChoiceAction } from "../../shared/picker/source"
  import type { PickerText } from "./text"
  import Glyph from "../components/Glyph.svelte"
  import { checkGlyph, loaderGlyph } from "../components/glyphs"
  import PickerIcon from "./PickerIcon.svelte"

  let {
    picker, row, check, text, platform, everyAccount, result, onactivate, onrefresh, onpin, onremove, onundo
  }: {
    picker: PickerModel
    row: PickerRow
    check: PickerRow["check"]
    text: PickerText
    platform: Platform["os"]
    everyAccount: boolean
    result: string | null
    onactivate: (action?: ChoiceAction | "retry") => void
    onrefresh: () => void
    onpin: () => void
    onremove: () => void
    onundo: () => void
  } = $props()

  const uid = $props.id()
  const title = $derived(text.rowTitle(row, everyAccount))
  const key = $derived(row.key === null ? null : display(row.key, platform))
  const saved = $derived.by(() => {
    if (row.status.kind === "unchosen") return text.pickSaved(row.status.save, picker.site, title)
    if (row.busy && picker.mode === "choose" && (row.status.kind === "added" || row.status.kind === "already-in")) {
      return text.pickSaved(row.status.kind, picker.site, title)
    }
    return null
  })
  const recovery = $derived(row.status.kind === "unchosen" ? row.status.recovery : undefined)
  const retry = $derived((row.status.kind === "unchosen" || row.status.kind === "save-failed" || row.status.kind === "unchecked") && !row.busy && !picker.closed)
  const marked = $derived(row.mark !== null && picker.mode !== "save")
  const describedby = $derived([`${uid}-details`, `${uid}-status`, check === "unknown" ? `${uid}-unknown` : null, marked ? `${uid}-mark` : null].filter(Boolean).join(" "))
  const status = $derived.by(() => {
    if (row.busy) return text.label("busy")
    if (result) return result
    switch (row.status.kind) {
      case "unchosen": {
        if (row.status.undo === "failed") return text.label("undoFailed")
        if (!recovery) return text.refusal[row.status.reason]
        if (recovery.kind === "finish") return ""
        if (recovery.kind === "deleted") return text.label("missingShortcut")
        if (recovery.kind === "unreadable") return text.currentChoice(picker.shortcutName, undefined)
        const current = recovery.current ? picker.playlistTitle(recovery.current) ?? text.label("titleUnavailable") : null
        const destination = text.currentChoice(picker.shortcutName, current)
        if (recovery.kind === "conflict") return destination
        const reason = row.status.reason === "invalid" ? text.label("rejectedChoice") : text.refusal[row.status.reason]
        return `${reason} ${destination}`
      }
      case "added": return text.pickSaved("added", picker.site, title)
      case "present": return text.pickSaved("present", picker.site, title)
      case "unchecked": return text.label(picker.needsYouTube ? "noYouTubeCheck" : "duplicateRisk")
      case "already-in": return text.label("alreadyIn")
      case "save-failed": return text.label("couldNotSave")
      case "remove-failed": return text.label("couldNotRemove")
      case "removed": return text.label("removed")
      case "refused": return text.refusal[row.status.reason]
      default: return null
    }
  })

  // Enter and Space choose the row on keydown, as a checkbox does. A modified, composing or repeated press does nothing.
  function keydown(event: KeyboardEvent) {
    if (event.key !== " " && event.key !== "Enter") return
    event.preventDefault()
    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && !event.repeat) choose()
  }
  function choose() {
    if (!row.busy && !picker.closed) onactivate()
  }
</script>

<li class="playlist-row" data-mode={picker.mode} data-busy={row.busy} data-check={check}>
  <!-- A native checkbox button, so popovers.js carries no Bits UI (UI-RULE-39). -->
  <button
    type="button"
    role="checkbox"
    aria-checked={check === "unknown" || check === "loading" ? "mixed" : check === "on"}
    aria-readonly={row.busy || picker.closed}
    aria-disabled={row.busy || picker.closed || undefined}
    aria-busy={row.busy || check === "loading" || undefined}
    aria-labelledby="{uid}-title"
    aria-describedby={describedby}
    class="row-choice"
    data-picker-row={row.id}
    onkeydown={keydown}
    onclick={choose}
  >
    <span class="thumbnail" aria-hidden="true">
      {#if row.thumb}<img src={row.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" />{:else}<PickerIcon name="playlist" />{/if}
    </span>
    <span class="row-copy">
      <span id="{uid}-title" class="row-title">{title}</span>
      <span id="{uid}-details" class="row-details">
        {#if row.privacy !== null && row.listed === "listed"}
          <PickerIcon name={row.privacy === "PRIVATE" ? "lock" : row.privacy === "UNLISTED" ? "link" : "globe"} />
        {/if}
        <span>{text.rowDetails(row, picker.site)}</span>
      </span>
      <span id="{uid}-status" class="row-status" class:empty={status === null} class:confirmed={["present", "added", "already-in", "removed"].includes(row.status.kind)} aria-live="polite">{#if saved}<span class="row-saved">{saved}</span>{/if}<span>{status ?? ""}</span></span>
    </span>
    {#if key}<kbd aria-label={text.shortcutLabel(key)}>{key}</kbd>{/if}
    <span aria-hidden="true" class="check" class:checking={check === "loading"} title={check === "unknown" ? text.label("uncheckedRow") : undefined}>
      {#if row.busy && !(saved && check === "on")}<Glyph glyph={loaderGlyph} class="motion-safe:animate-spin" />{:else if check === "on"}<Glyph glyph={checkGlyph} />{:else if check === "unknown"}?{/if}
    </span>
    {#if check === "unknown"}<span class="sr-only" id="{uid}-unknown">{text.label("uncheckedRow")}</span>{/if}
  </button>
  {#if picker.pins !== "none"}
    <button
      type="button" class="pin" class:pinned={row.pinned}
      disabled={picker.pins === "private" || picker.closed}
      aria-disabled={row.busy || undefined}
      aria-pressed={row.pinned}
      aria-label={text.pinName(title, row.pinned)}
      aria-describedby={picker.pins === "private" ? `${uid}-private` : undefined}
      title={picker.pins === "private" ? text.label("privatePin") : text.label(row.pinned ? "pinned" : "pin")}
      onclick={() => { if (!row.busy) onpin() }}
    ><PickerIcon name="pin" /></button>
    {#if picker.pins === "private"}<span class="sr-only" id="{uid}-private">{text.label("privatePin")}</span>{/if}
  {/if}
  <!-- Under the text column, so the check and the pin keep one column on every row. -->
  {#if retry || marked}
    <span class="row-extras">
      {#if retry}
        {#if row.status.kind === "unchosen" && row.status.undo === "offered"}<button type="button" class="row-action" onclick={onundo}>{text.label("undo")}</button>{/if}
        {#if row.status.kind === "unchecked"}
          <button type="button" class="row-action" onclick={onrefresh} disabled={picker.list.refreshing}>{text.label("refresh")}</button>
        {:else if recovery?.kind === "conflict"}
          {@const current = recovery.current}
          <button type="button" class="row-action" onclick={() => onactivate({ kind: "replace", current })}>{text.useInstead(title)}</button>
        {:else if recovery?.kind !== "deleted"}
          <button type="button" class="row-action" onclick={() => onactivate("retry")}>{text.label(recovery?.kind === "unreadable" ? "checkChoice" : recovery?.kind === "finish" ? "finishChoice" : "tryAgain")}</button>
        {/if}
      {/if}
      {#if marked}
        <span id="{uid}-mark" class="mark">{row.mark === "missing" ? text.label("missing") : text.label("full")}</span>
        <button type="button" class="row-action" aria-label={text.removeName(title)} aria-disabled={row.busy || undefined} onclick={() => { if (!row.busy) onremove() }}>{text.label("remove")}</button>
      {/if}
    </span>
  {/if}
</li>

<style>
  /* --thumb and --gap place the extras line under the text column. */
  .playlist-row { --thumb: 64px; --gap: 12px; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 4px; padding: 4px 8px; border-radius: var(--radius); }
  .playlist-row:hover, .playlist-row:focus-within { background: var(--muted); }
  :global(.row-choice) { display: flex; align-items: center; gap: var(--gap); min-width: 0; padding: 8px 4px; border: 0; background: transparent; color: inherit; text-align: start; cursor: pointer; border-radius: 8px; }
  :global(.row-choice[aria-disabled="true"]) { cursor: progress; }
  .thumbnail { width: var(--thumb); aspect-ratio: 16 / 9; flex-shrink: 0; display: grid; place-items: center; overflow: hidden; border-radius: 6px; background: var(--secondary); color: var(--muted-foreground); }
  .thumbnail img { width: 100%; height: 100%; object-fit: cover; }
  .row-copy { min-width: 0; flex: 1; }
  .row-title { display: block; font-size: 14px; font-weight: 550; line-height: 1.35; overflow-wrap: anywhere; }
  .row-details { display: flex; align-items: center; gap: 4px; margin-top: 2px; color: var(--muted-foreground); font-size: 12px; line-height: 1.4; }
  .row-details :global(svg) { width: 13px; height: 13px; flex-shrink: 0; }
  .row-status { display: block; overflow-wrap: anywhere; color: var(--destructive); font-size: 12px; line-height: 1.4; }
  .row-status.empty { display: none; }
  .row-saved { display: block; color: var(--muted-foreground); }
  .row-status.confirmed { color: var(--muted-foreground); }
  [data-busy="true"] .row-status { color: var(--muted-foreground); }
  kbd { flex-shrink: 0; color: var(--muted-foreground); background: var(--card); border: 1px solid var(--border); border-radius: 5px; padding: 2px 5px; font: inherit; font-size: 11px; line-height: 1.4; white-space: nowrap; }
  .check { display: grid; place-items: center; width: 18px; height: 18px; flex-shrink: 0; border: 1.5px solid var(--input); border-radius: 5px; }
  .check :global(svg) { width: 14px; height: 14px; }
  [data-check="on"] .check { border-color: var(--primary); background: var(--primary); color: var(--primary-foreground); }
  [data-mode="save"][data-check="on"] .check { border-color: var(--success); background: var(--success); color: var(--card); }
  [data-check="unknown"] .check { border-style: dashed; color: var(--muted-foreground); font-size: 12px; font-weight: 600; line-height: 1; }
  .checking { background: var(--input); animation: checking 1.2s ease-in-out infinite; }
  .row-extras { grid-column: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: -4px 0 0; padding: 0 0 8px calc(4px + var(--thumb) + var(--gap)); }
  .pin { display: grid; place-items: center; width: 32px; height: 32px; color: var(--muted-foreground); border: 0; border-radius: 8px; background: transparent; opacity: 0; cursor: pointer; }
  .pin.pinned, .playlist-row:hover .pin, .playlist-row:focus-within .pin { opacity: 1; }
  .pin.pinned { color: var(--primary); }
  .pin.pinned :global(svg) { fill: color-mix(in oklch, var(--primary) 22%, transparent); }
  .pin:disabled { cursor: not-allowed; opacity: .45; }
  .pin:hover:not(:disabled), .row-action:hover { background: var(--accent); }
  .mark { color: var(--warning); font-size: 12px; font-weight: 600; }
  .row-action { min-height: 24px; overflow-wrap: anywhere; margin-inline: -4px; padding: 2px 4px; border: 0; border-radius: 4px; background: transparent; color: var(--primary); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @keyframes checking { 50% { opacity: .4; } }
  @media (prefers-reduced-motion: reduce) { .checking { animation: none; } }
  @media (hover: none) { .pin { opacity: 1; } }
  /* The picker panel is the container, so the popup (360 px) and YouTube's 320 px picker both get the narrow row. */
  @container picker (max-width: 380px) { .playlist-row { --thumb: 44px; --gap: 8px; } }
</style>
