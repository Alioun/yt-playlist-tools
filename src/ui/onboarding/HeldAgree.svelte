<script lang="ts">
  import { untrack } from "svelte"
  import Button from "../components/Button.svelte"
  import Disclosure from "../components/Disclosure.svelte"
  import Glyph from "../components/Glyph.svelte"
  import { circleAlertGlyph } from "../components/glyphs"
  import Mark from "../components/Mark.svelte"
  import { FIRST_RUN_DISCLOSURE_VERSION, matchesRenderedDisclosure } from "../backend/rendered-disclosure"
  import type { PageState } from "../lib/page-state.svelte"
  import type { FirstRunText } from "./text"

  // Review after a disclosure change or withdrawal (FT-35, R167): the disclosure again, with no feature choices. Agree saves consent and turns
  // the features back on, and each job the withdrawal paused waits for its own Continue in Settings › Privacy & data (R181).
  let { pageState, text, markSrc, paused, updated }: { pageState: PageState; text: FirstRunText; markSrc: string; paused: number; updated: boolean } = $props()
  const { i18n, backend, platform } = untrack(() => pageState.page)
  let phase = $state<"review" | "agreeing" | "done">("review")
  let failure = $state<string | null>(null)
  let left = $state(untrack(() => paused))
  let features = $state(true)

  async function agree() {
    if (phase !== "review") return
    phase = "agreeing"
    failure = null
    if (!matchesRenderedDisclosure(platform.browser, text.disclosure)) { phase = "review"; failure = text.copy.consent.refused.unavailable; return }
    const result = await backend.call("ui.heldAgree", { action: "agree", displayedVersion: FIRST_RUN_DISCLOSURE_VERSION })
    if (result.kind === "answered" && result.result.kind === "agreed") { left = result.result.paused; features = result.result.features; phase = "done"; return }
    phase = "review"
    const reason = result.kind === "answered" && result.result.kind === "refused" ? result.result.reason : "unavailable"
    failure = text.copy.consent.refused[reason === "failed" ? "rejected" : reason]
  }
  const pausedLine = $derived(left === 0 ? null : i18n.message(i18n.plural(left) === "one" ? "held_paused_one" : "held_paused_other", { count: i18n.number(left) }))
</script>

<div class="bg-brand-wash min-h-screen">
  <div class="mx-auto flex max-w-[700px] flex-col gap-6 px-6 pt-12 pb-10" data-held-agreement>
    <Mark src={markSrc} size={56} />
    {#if phase === "done"}
      <section class="bg-card flex flex-col gap-3 rounded-2xl border p-6" role="status">
        <h1 class="text-xl font-semibold">{i18n.message("held_done")}</h1>
        <p class="text-[14.5px]">{i18n.message(features ? "held_done_on" : "held_done_held")}</p>
        {#if features && pausedLine}<p class="text-[14.5px]">{pausedLine}</p>{/if}
        {#if !features || pausedLine}
          <Button variant="outline" class="self-start" onclick={() => pageState.page.openSettings("privacy")}>{i18n.message("firstRun_finish_openSettings")}</Button>
        {/if}
      </section>
    {:else}
      <Disclosure context="upgrade-note" text={text.disclosure} browser={platform.browser} level={1}>
        {#snippet lead()}
          <p class="text-muted-foreground mt-2 text-[15px]">{i18n.message(updated ? "held_updated" : "held_lead")}</p>
          {#if updated}<p class="mt-2 text-[14.5px]">{i18n.message("playingQueue_help")}</p>{/if}
          {#if pausedLine}<p class="mt-2 text-[14.5px]">{pausedLine}</p>{/if}
        {/snippet}
      </Disclosure>
      {#if failure}
        <p role="alert" class="border-warning-border bg-warning-soft flex items-start gap-2 rounded-xl border p-4 text-[13.5px] leading-[1.5]">
          <Glyph glyph={circleAlertGlyph} class="text-warning mt-0.5 size-4 shrink-0" />{failure}
        </p>
      {/if}
      <div class="flex flex-wrap gap-2">
        <Button variant="brand" size="lg" pending={phase === "agreeing"} onclick={() => void agree()}>{i18n.message("firstRun_agree_none")}</Button>
      </div>
    {/if}
  </div>
</div>
