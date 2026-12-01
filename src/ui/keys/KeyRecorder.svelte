<script lang="ts">
  import { onDestroy, untrack } from "svelte"
  import { display, type ShortcutTarget } from "../../shared/keys"
  import type { KeyRecorderController } from "./controller"
  import type { KeyRecorderText } from "./text"
  import { recorderEvents } from "./dom"
  import Button from "../components/Button.svelte"
  import Glyph from "../components/Glyph.svelte"
  import { xGlyph } from "../components/glyphs"
  let { controller: owned, text, title, showTitle = true, commandsNote = true, note = null, targetName, os, browser }: {
    controller: KeyRecorderController
    text: KeyRecorderText
    title: string
    /** A table row that names the shortcut in its own cell hides the recorder's title; it still labels the buttons. */
    showTitle?: boolean
    /** A list of recorders shows the note that the browser's keys couldn't be read under its last row only. */
    commandsNote?: boolean
    /** A preset's "No key, because …" line (FT-04), shown while the recorder is idle. */
    note?: string | null
    targetName: (target: ShortcutTarget) => string
    os: "macos" | "windows" | "linux"
    browser: "Chrome" | "Firefox"
  } = $props()
  // The recorder owns its controller and disposes it on destroy, so a different controller needs a new mount.
  const controller = untrack(() => owned)
  let view = $state(controller.view())
  const unsubscribe = controller.subscribe(value => { view = value })
  onDestroy(() => { unsubscribe(); controller.dispose() })
  const uid = $props.id()
  const recording = $derived(view.recorder.kind === "recording")
  // display() joins caps with "+", except on macOS.
  const separator = $derived(os === "macos" ? "" : "+")
  function focusConflict(element: HTMLElement) {
    const previous = element.ownerDocument.activeElement
    element.querySelector<HTMLButtonElement>("button")?.focus()
    return { destroy() { if (previous instanceof HTMLElement && previous.isConnected) previous.focus() } }
  }
</script>

<div use:recorderEvents={controller} class="flex flex-wrap items-center gap-2">
  {#if showTitle}<span class="min-w-0 flex-1 text-sm">{title}</span>{/if}
  <!-- One field: the key as caps, or "Press keys…" or "No key", with × inside it (UI-PICK-23). -->
  <span
    data-recording={recording ? "" : undefined}
    class="border-input bg-card has-focus-visible:ring-ring/40 data-recording:border-primary data-recording:ring-ring/40 inline-flex min-h-8 items-center gap-0.5 rounded-lg border p-0.5 transition-[border-color,box-shadow] has-focus-visible:ring-3 data-recording:ring-3"
  >
    <button
      type="button"
      aria-label={text.record(title)}
      aria-describedby={note && !recording ? `${uid}-key ${uid}-note` : `${uid}-key`}
      disabled={view.busy}
      data-recording={recording ? "" : undefined}
      class="hover:bg-muted focus-visible:bg-muted inline-flex min-h-6 items-center gap-1 rounded-md px-1.5 text-[13px] outline-none disabled:opacity-60"
      onclick={() => controller.dispatch({ kind: "start" })}
    ><span id="{uid}-key" class="inline-flex items-center gap-1">{#if view.caps.length > 0}{#each view.caps as cap, index}{#if index > 0 && separator}<span class="text-muted-foreground text-[11px]">{separator}</span>{/if}<kbd class="border-border bg-muted text-foreground rounded border px-1.5 font-sans text-[12px] leading-[18px] shadow-[0_1px_0_var(--border)]">{cap}</kbd>{/each}{#if recording}<span class="text-primary">{separator}…</span>{/if}{:else if recording}<span aria-hidden="true" class="bg-primary size-1.5 rounded-full motion-safe:animate-pulse"></span><span class="text-primary">{view.label}</span>{:else}<span class="text-muted-foreground">{view.label}</span>{/if}</span></button>
    {#if !recording && view.recorder.key !== null}
      <button
        type="button"
        aria-label={text.clear(title)}
        disabled={view.busy}
        class="text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:text-foreground inline-flex size-6 items-center justify-center rounded-md outline-none disabled:opacity-60"
        onclick={() => controller.dispatch({ kind: "clear" })}
      ><Glyph glyph={xGlyph} class="size-3.5" /></button>
    {/if}
  </span>
  {#if note && !recording}<p id="{uid}-note" class="text-muted-foreground basis-full text-[12px]">{note}</p>{/if}
  <p aria-live="polite" class="text-muted-foreground basis-full text-[12px] empty:hidden">{[view.hint, view.busy ? text.saving : ""].filter(Boolean).join(" ")}</p>
  {#if view.conflict}
    <div use:focusConflict role="dialog" aria-label={text.conflictLabel} aria-modal="true" tabindex="-1" class="border-warning-border bg-warning-soft basis-full rounded-lg border p-3 text-sm">
      <p>{text.conflict(display(view.conflict.candidate, os), view.conflict.observations.map(row => targetName(row.target)))}</p>
      <div class="mt-2 flex gap-2">
        <Button size="sm" onclick={() => controller.dispatch({ kind: "use-here" })}>{text.useHere}</Button>
        <Button size="sm" variant="outline" onclick={() => controller.dispatch({ kind: "cancel" })}>{text.cancel}</Button>
      </div>
    </div>
  {/if}
  {#each view.warnings as warning}<p class="text-muted-foreground basis-full text-[12px]">{text.warning(warning, view.label, browser)}</p>{/each}
  {#if commandsNote && view.commands === "unavailable"}<p class="text-muted-foreground basis-full text-[12px]">{text.commandsUnavailable}</p>{/if}
  {#if view.answer?.kind === "refused"}<p role="status" class="text-destructive basis-full text-[12px]">{text.answer(view.answer.reason)}</p>{/if}
</div>
