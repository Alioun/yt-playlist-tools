<script lang="ts">
  import { onDestroy, untrack, type Snippet } from "svelte"
  import Button from "../components/Button.svelte"
  import Disclosure from "../components/Disclosure.svelte"
  import FeatureChoice from "../components/FeatureChoice.svelte"
  import FootprintTag from "../components/FootprintTag.svelte"
  import Glyph from "../components/Glyph.svelte"
  import { circleAlertGlyph, externalLinkGlyph, moonGlyph, settingsGlyph } from "../components/glyphs"
  import Mark from "../components/Mark.svelte"
  import RichText from "../components/RichText.svelte"
  import { display } from "../../shared/keys/policy"
  import type { NotePercentage } from "../../shared/contracts/ui-pages"
  import type { ClaimNotice, UpgradeDetails } from "../../shared/model/types"
  import type { Snapshot } from "../../shared/model/settings-view"
  import type { AccountKey, PlaylistId } from "../../shared/model/validation"
  import { claimLeftOut } from "../lib/claim-outcome"
  import { featurePermissionNeeds } from "../backend/shared-settings"
  import { FIRST_RUN_DISCLOSURE_VERSION, matchesRenderedDisclosure } from "../backend/rendered-disclosure"
  import type { PageState } from "../lib/page-state.svelte"
  import type { FirstRunText } from "./text"
  import type { PageFeatureId } from "./features"

  // The upgrade note (UI-ONB-06, UI-ONB-07, REL-CON-04 to REL-CON-06): what carried over from 1.4.5, paused until
  // Agree, what's new, and the disclosure. Before Agree it shows only stored values and reads nothing from YouTube.
  let { pageState, text, markSrc, details }: { pageState: PageState; text: FirstRunText; markSrc: string; details: Snapshot<UpgradeDetails> } = $props()
  const { i18n, backend, platform } = untrack(() => pageState.page)
  const found = untrack(() => details)
  const keptAutoAdd = found.autoAdd.kept > 0
  const keyConverts = found.shortcut.key !== null && (found.shortcut.note === "ok" || found.shortcut.note === "ctrl-never-fired")
  const keptShortcut = found.shortcut.playlist || found.shortcut.key !== null || found.shortcut.note === "unconvertible"
  let autoAdd = $state(keptAutoAdd)
  let shortcuts = $state(keyConverts)
  let picked = $state<PageFeatureId[]>([])
  let syncOn = $state(false)
  let answer = $state<"immediate" | "half">(!found.pct.authorised ? "half" : "immediate")
  const questions = found.pct.authorised
    ? ([["immediate", "note_question_unset_start"], ["half", "note_question_unset_half"]] as const)
    : ([["half", "note_question_neverAuthorised_half"], ["immediate", "note_question_start"]] as const)
  let phase = $state<"review" | "not-now" | "agreeing" | "done">("review")
  let failure = $state<string | null>(null)
  let attempt = 1
  const others = untrack(() => text).features.firstRunFeatures.filter(feature => feature.id !== "auto-add" && (feature.id !== "shortcuts" || !keptShortcut))
  const selected = $derived([...autoAdd && keptAutoAdd ? ["auto-add" as const] : [], ...shortcuts && keyConverts ? ["shortcuts" as const] : [], ...picked])
  // N counts every ticked row, Settings sync's included (REL-CON-04).
  const count = $derived(selected.length + (syncOn ? 1 : 0))
  const key = found.shortcut.key ? display(found.shortcut.key, platform.os) : ""
  const percentage = (): NotePercentage => found.pct.wasUnset ? answer : "keep"

  // The note marks itself seen the first time it's on screen, so it never reopens (REL-CON-25).
  let seen = false
  const look = () => { if (!seen && document.visibilityState === "visible") { seen = true; void backend.call("ui.noteSeen", {}) } }
  look()
  document.addEventListener("visibilitychange", look)
  onDestroy(() => document.removeEventListener("visibilitychange", look))

  function agree() {
    const settings = pageState.settings
    if (!settings || phase === "agreeing") return
    const needs = selected.reduce((sum, feature) => {
      const next = featurePermissionNeeds({ kind: "feature", feature, value: true } as never, settings)
      return { music: sum.music || next.music, browserMenu: sum.browserMenu || next.browserMenu }
    }, { music: false, browserMenu: false })
    const grant = needs.music || needs.browserMenu ? backend.access.requestCombined(needs) : Promise.resolve(null)
    phase = "agreeing"; failure = null
    void (async () => {
      await grant
      if (!matchesRenderedDisclosure(platform.browser, text.disclosure)) { phase = "review"; failure = text.copy.consent.refused.unavailable; return }
      const result = await backend.call("ui.noteAgree", { change: { displayedVersion: FIRST_RUN_DISCLOSURE_VERSION, attempt: attempt++, selected, syncOn, percentage: percentage() } })
      await pageState.refreshAccess()
      if (result.kind === "answered" && result.result.kind === "agreed") { phase = "done"; void pageState.refreshAccount(); return }
      phase = "review"
      failure = result.kind === "answered" && result.result.kind === "not-agreed" ? text.copy.consent.refused[result.result.reason] : text.copy.consent.refused.unavailable
    })()
  }
  // The claim result shows once, here while the note is open, else in the popup (ACC-32). The note keeps the notice it
  // shows and marks it seen, so the popup doesn't repeat it.
  let claim = $state.raw<Snapshot<ClaimNotice> | null>(null)
  $effect(() => {
    const device = pageState.ready?.device
    const notice = device?.kind === "current" ? device.device.claimNotice : null
    if (phase !== "done" || claim || !notice || pageState.private) return
    claim = notice
    void backend.call("ui.claimSeen", { acct: notice.acct as AccountKey })
  })
  function claimed(notice: Snapshot<ClaimNotice>): string {
    const account = pageState.accountName(notice.acct as AccountKey)
    const { skipped, text } = claimLeftOut(i18n, notice)
    // Only choices actually claimed are named, by the titles this browser knows (REL-CON-10).
    const titles = (notice.claim?.playlists ?? []).flatMap(id => pageState.title(id as PlaylistId, notice.acct as AccountKey) ?? [])
    const lead = skipped ? i18n.message("note_outcome_checked", { account })
      : titles.length ? i18n.message("note_outcome_claimed", { account, titles: titles.join(", ") })
        : i18n.message("note_outcome_claimedUntitled", { account })
    return text ? `${lead} ${text}` : lead
  }
  // REL-CON-10's outcomes after Agree. Claiming leaves the 1.x setup unclaimed while the signed-in account doesn't own
  // its playlists or its lookup brought no answer. So a pending unclaimed setup with no claim result, and no setup of this
  // account's, still waits for its account (ACC-33), as the popup's banner says.
  const outcome = $derived.by((): { readonly text: string; readonly switchAccount?: true } => {
    if (!keptAutoAdd && !keptShortcut) return { text: i18n.message("note_outcome_nothing") }
    if (claim) return { text: claimed(claim) }
    const account = pageState.account
    if (account?.kind !== "account" || account.source === "last-account") return { text: i18n.message("note_outcome_noTab") }
    if (!account.signedIn) return { text: i18n.message("note_outcome_signedOut") }
    if (pageState.ready?.unclaimed && !pageState.ready.setups.some(entry => entry.acct === account.acct)) return { text: i18n.message("note_outcome_otherAccount"), switchAccount: true }
    return { text: i18n.message("note_outcome_nothing") }
  })
  const agreeLabel = $derived(count === 0 ? i18n.message("firstRun_agree_none")
    : i18n.message(i18n.plural(count) === "one" ? "firstRun_agree_one" : "firstRun_agree_other", { count: i18n.number(count) }))
</script>

{#snippet kept(feature: "auto-add" | "shortcuts", id: string, lines: Snippet)}
  {@const choice = text.features.featureOf(feature)}
  <div class="bg-card flex items-start gap-3 rounded-xl border p-4">
    {#if feature === "auto-add"}
      <input {id} type="checkbox" class="accent-primary mt-1 size-4 shrink-0" bind:checked={autoAdd} />
    {:else}
      <input {id} type="checkbox" class="accent-primary mt-1 size-4 shrink-0" bind:checked={shortcuts} disabled={!keyConverts} />
    {/if}
    <div class="min-w-0 flex-1">
      <label for={id} class="text-[15px] leading-6 font-semibold">{choice.name}</label>
      <span class="mt-1.5 block"><FootprintTag footprint={choice.footprint} label={text.features.footprintText[choice.footprint]} /></span>
      <div class="mt-3 grid gap-1.5 text-[14px] leading-[1.5]">{@render lines()}</div>
    </div>
  </div>
{/snippet}

{#snippet autoAddLines()}
  <p>{i18n.message(found.pct.authorised ? i18n.plural(found.autoAdd.kept) === "one" ? "note_autoAdd_playlists_one" : "note_autoAdd_playlists_other"
    : i18n.plural(found.autoAdd.kept) === "one" ? "note_autoAdd_neverAuthorised_one" : "note_autoAdd_neverAuthorised_other", { count: i18n.number(found.autoAdd.kept) })}</p>
  {#if found.autoAdd.dropped > 0}<p class="text-muted-foreground">{i18n.message(i18n.plural(found.autoAdd.dropped) === "one" ? "note_autoAdd_dropped_one" : "note_autoAdd_dropped_other", { count: i18n.number(found.autoAdd.dropped) })}</p>{/if}
  {#if found.pct.wasUnset}
    <fieldset class="bg-muted/60 my-1 grid gap-2 rounded-lg p-3">
      <legend class="float-left mb-1 font-medium">{i18n.message(found.pct.authorised ? "note_question_unset" : "note_question_neverAuthorised")}</legend>
      {#each questions as [value, label] (value)}
        <label class="flex items-center gap-2.5"><input type="radio" name="note-question" class="accent-primary size-4 shrink-0" checked={answer === value} onchange={() => { answer = value }} />{i18n.message(label)}</label>
      {/each}
    </fieldset>
  {:else}
    <p>{i18n.message("note_autoAdd_percent", { percent: i18n.number(found.pct.value) })}</p>
  {/if}
  <ul class="text-muted-foreground grid gap-1.5">
    <li>{i18n.message("note_autoAdd_counts")}</li>
    <li>{i18n.message("note_autoAdd_once")}</li>
    <li>{i18n.message(found.feedback ? "note_autoAdd_feedbackOn" : "note_autoAdd_feedbackOff")}</li>
    <li>{i18n.message("note_autoAdd_shorts")}</li>
  </ul>
{/snippet}

{#snippet shortcutLines()}
  {#if found.shortcut.note === "unconvertible"}<p>{i18n.message("note_shortcuts_unconvertible", { raw: found.shortcut.raw })}</p>
  {:else if found.shortcut.note === "no-key"}<p>{i18n.message("note_shortcuts_noKey")}</p>
  {:else if found.shortcut.note === "no-playlist"}<p>{i18n.message("note_shortcuts_noPlaylist", { key })}</p>
  {:else}
    <p>{i18n.message("note_shortcuts_saves", { key })}</p>
    {#if found.shortcut.note === "ctrl-never-fired"}<p>{i18n.message("note_shortcuts_ctrlFixed", { key })}</p>{/if}
    <ul class="text-muted-foreground grid gap-1.5">
      <li>{i18n.message("note_shortcuts_bareKey")}</li>
      <li>{i18n.message("note_shortcuts_alsoNew")}</li>
    </ul>
  {/if}
{/snippet}

<div class="bg-brand-wash min-h-screen">
  <div class="mx-auto flex max-w-[700px] flex-col gap-6 px-6 pt-12 pb-10" data-upgrade-note>
    <header class="flex flex-col gap-4">
      <Mark src={markSrc} size={56} />
      <h1 class="text-[30px] leading-tight font-semibold tracking-[-0.022em]">{i18n.message("note_title")}</h1>
      <div class="text-[14.5px] leading-relaxed">
        <p><RichText parts={i18n.rich(found.credentialsDeleted ? "note_credentials" : "note_credentials_unknown")} /></p>
        <p class="text-muted-foreground mt-1.5 text-[14px]">
          <a class="text-primary focus-visible:ring-ring/40 rounded-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-3" href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">{i18n.message("googleAccess_link")}</a>
          · {i18n.message("googleAccess_cloudProject")}
        </p>
      </div>
      <p class="text-[14.5px] leading-relaxed"><RichText parts={i18n.rich("note_pin")} /></p>
      <p class="text-[14.5px] leading-relaxed"><RichText parts={i18n.rich("note_whyName")} /></p>
    </header>
    {#if pageState.access && !pageState.access.www}
      <section class="border-warning-border bg-warning-soft flex flex-col gap-2 rounded-xl border p-4 text-[14px]" role="alert">
        <p>{i18n.message("note_noAccess")}</p>
        <Button size="sm" class="self-start" onclick={() => { void backend.access.request("www").then(() => pageState.refreshAccess()) }}>{i18n.message("firstRun_finish_giveAccess")}</Button>
      </section>
    {/if}
    {#if pageState.ready?.leftBehind}
      <!-- Settings › Privacy & data's "Waiting for your review" holds an earlier version's choices (UI-ONB-11, R181). -->
      <section class="bg-card flex flex-col gap-2 rounded-xl border p-4 text-[14px]">
        <p>{i18n.message("note_recoveryWaiting")}</p>
        <Button variant="outline" size="sm" class="self-start" onclick={() => pageState.page.openSettings("privacy")}>{i18n.message("note_reviewInSettings")}</Button>
      </section>
    {/if}
    {#if phase === "done"}
      <section class="bg-card flex flex-col gap-3 rounded-2xl border p-6" role="status">
        <h2 class="text-xl font-semibold">✓ {i18n.message("note_done")}</h2>
        <p class="text-[14.5px]">{outcome.text}</p>
        {#if outcome.switchAccount}
          <Button variant="outline" size="sm" class="self-start" onclick={() => pageState.page.open("https://www.youtube.com/channel_switcher")}>{i18n.message("note_switchAccount")}</Button>
        {/if}
        <div class="mt-2 flex flex-wrap gap-3">
          <Button size="lg" onclick={() => pageState.page.open("https://www.youtube.com/")}>{i18n.message("firstRun_finish_openYouTube")}<Glyph glyph={externalLinkGlyph} /></Button>
          <Button variant="outline" size="lg" onclick={() => pageState.page.openSettings()}><Glyph glyph={settingsGlyph} />{i18n.message("firstRun_finish_openSettings")}</Button>
        </div>
      </section>
    {:else}
      {#if keptAutoAdd || keptShortcut}
        <section class="flex flex-col gap-3" aria-labelledby="kept-heading">
          <h2 id="kept-heading" class="text-xl font-semibold">{i18n.message("note_kept_heading")} · <em class="text-muted-foreground font-normal">{i18n.message("note_kept_paused")}</em></h2>
          {#if keptAutoAdd}
            {@render kept("auto-add", "kept-auto-add", autoAddLines)}
          {/if}
          {#if keptShortcut}
            {@render kept("shortcuts", "kept-shortcuts", shortcutLines)}
          {/if}
        </section>
      {/if}
      <section class="flex flex-col gap-3" aria-labelledby="new-heading">
        <h2 id="new-heading" class="text-xl font-semibold">{i18n.message("note_new_heading")}</h2>
        <p class="text-muted-foreground text-[14px]">{i18n.message("note_new_lead")}</p>
        {#each others as feature (feature.id)}
          <FeatureChoice name={feature.name} description={feature.description} footprint={feature.footprint} footprintLabel={text.features.footprintText[feature.footprint]}
            checked={picked.includes(feature.id)} onchange={next => { picked = next ? [...picked, feature.id] : picked.filter(id => id !== feature.id) }} />
        {/each}
        <FeatureChoice name={text.features.syncFeature.name} description={text.features.syncFeature.description(platform.browser)} footprint={text.features.syncFeature.footprint}
          footprintLabel={text.features.footprintText[text.features.syncFeature.footprint]} checked={syncOn} onchange={next => { syncOn = next }} />
      </section>
      <section class="flex flex-col gap-4">
        <Disclosure context="upgrade-note" text={text.disclosure} browser={platform.browser} level={2} />
        {#if failure}
          <p role="alert" class="border-warning-border bg-warning-soft flex items-start gap-2 rounded-xl border p-4 text-[13.5px] leading-[1.5]">
            <Glyph glyph={circleAlertGlyph} class="text-warning mt-0.5 size-4 shrink-0" />{failure}
          </p>
        {/if}
        {#if phase === "not-now"}
          <p role="status" class="bg-muted/70 flex items-start gap-2 rounded-lg px-3 py-2.5 text-[14px] leading-[1.5]">
            <Glyph glyph={moonGlyph} class="text-muted-foreground mt-0.5 size-4 shrink-0" />{i18n.message("note_notNow")}
          </p>
        {/if}
        <div class="flex flex-wrap gap-2">
          <Button variant="brand" size="lg" pending={phase === "agreeing"} onclick={agree}>{agreeLabel}</Button>
          {#if phase !== "not-now"}<Button variant="outline" size="lg" onclick={() => { phase = "not-now" }}>{i18n.message("firstRun_consent_notNow")}</Button>{/if}
        </div>
      </section>
    {/if}
  </div>
</div>
