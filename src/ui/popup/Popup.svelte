<script lang="ts">
  import { onDestroy, untrack } from "svelte"
  import type { BannerAction } from "../components/BannerCard.svelte"
  import Button from "../components/Button.svelte"
  import Glyph from "../components/Glyph.svelte"
  import { chevronDownGlyph, clockGlyph, gearGlyph, triangleAlertGlyph, userGlyph } from "../components/glyphs"
  import Mark from "../components/Mark.svelte"
  import SiteTabs from "../components/SiteTabs.svelte"
  import type { RecoveryResult, RecoveryTarget } from "../../shared/contracts/ui-pages"
  import type { Site } from "../../shared/contracts/vocabulary"
  import { needsMusicChoice } from "../../shared/features/access"
  import type { FeatureSettingAnswer } from "../../shared/contracts/shared-settings"
  import { createFeatureCopy, type PageFeatureId } from "../onboarding/features"
  import type { ExtensionPage } from "../shell/start"
  import { PageState } from "../lib/page-state.svelte"
  import { banners, RESET_SEEN_KEY, type Banner } from "../lib/notices"
  import { accessSite, heldMessage, heldReason, isOn, shortcutsMusicHeld, wwwRows, type Held } from "../lib/held"
  import { summary } from "../lib/summaries"
  import { healthLine, stripLine } from "../lib/health"
  import { relativeTime } from "../lib/time"
  import { GatherRow } from "../lib/gather.svelte"
  import type { GatherLineAction } from "../../shared/contracts/ui-gather"
  import type { AccountKey } from "../../shared/model/validation"
  import FeatureRow from "./FeatureRow.svelte"
  import type { SheetTarget } from "../features/source"

  let { page, markSrc }: { page: ExtensionPage; markSrc: string } = $props()
  // The first view's stylesheet covers only the first view; each lazy part waits for the whole popup's (Q-PERF-35 rule 6).
  const styled = <Part,>(part: Promise<Part>) => Promise.all([part, import("./lazy.css")]).then(([loaded]) => loaded)
  const pageState = new PageState(untrack(() => page))
  const { i18n } = untrack(() => page)
  const features = createFeatureCopy(i18n)
  const gatherRow = new GatherRow(untrack(() => page))
  onDestroy(() => { pageState.dispose(); gatherRow.dispose() })
  type Unverified = Extract<RecoveryResult, { kind: "unverified" }>
  type Warning = { kind: "service"; repeat: boolean } | { kind: "tab"; target?: RecoveryTarget; step?: Unverified["step"]; reload: boolean }
  const serviceKey = "perchling.serviceUnavailable"
  let warning = $state.raw<Warning | null>(null)
  let checking = $state(false)
  let checked = false
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  function stopCheck() {
    generation++
    clearTimeout(timer)
    warning = null
    checking = false
  }
  onDestroy(stopCheck)
  async function check(action: "check" | "retry" | "reload", target?: RecoveryTarget, delayed = false) {
    if (checking || !pageState.agreed) return
    const ticket = ++generation
    checking = true
    const until = Date.now() + 2000
    const payload = target ? { action, tabId: target.tabId, site: target.site, until } : { action: "check" as const, until }
    const answer = await page.backend.call("ui.recover", payload)
    if (ticket !== generation || !pageState.agreed) return
    checking = false
    if (answer.kind !== "answered") {
      const repeat = !page.private && localStorage.getItem(serviceKey) === "1"
      if (!page.private) localStorage.setItem(serviceKey, "1")
      warning = { kind: "service", repeat }
      return
    }
    if (!page.private) localStorage.removeItem(serviceKey)
    const result = answer.result
    if (result.kind === "ready") {
      warning = null
      return
    }
    const selected = result.kind === "unverified" ? result : target
    if (action === "check" && !delayed) {
      timer = setTimeout(() => { void check("check", selected, true) }, 1000)
      return
    }
    const step = result.kind === "unverified" ? result.step : undefined
    warning = { kind: "tab", target: selected, step, reload: action === "retry" && !!target && (step === "files" || step === "connection") }
  }
  $effect(() => {
    if (!pageState.agreed) {
      checked = false
      untrack(stopCheck)
    } else if (!checked) {
      checked = true
      untrack(() => { void check("check") })
    }
  })
  const SITE_KEY = "perchling.popupSite"
  let chosenSite = $state<Site | null>(null)
  let lines = $state<Partial<Record<PageFeatureId, { text: string; tone: "muted" | "warning" | "destructive" }>>>({})
  let sheet = $state<{ readonly kind: "consent"; readonly feature: PageFeatureId } | { readonly kind: "recent" } | { readonly kind: "save"; readonly target: SheetTarget } | null>(null)
  const save = (target: SheetTarget) => { sheet = { kind: "save", target } }
  let pausing = $state(false)
  // With two or more setups, in a normal window, the header's account is a menu of which setup to show (UI-POP-07).
  let menuOpen = $state(false)
  let menuButton: HTMLButtonElement | undefined = $state()
  const menuable = $derived(pageState.agreed && !pageState.private && (pageState.ready?.setups.length ?? 0) >= 2)

  const view = $derived(pageState.ready)
  const settings = $derived(pageState.settings)
  const device = $derived(view?.device.kind === "current" ? view.device.device : null)
  const openedOn = $derived(pageState.status?.kind === "status" && pageState.status.tab.kind === "site" ? pageState.status.tab.site : null)
  const site = $derived<Site>(chosenSite ?? openedOn ?? (localStorage.getItem(SITE_KEY) === "music" ? "music" : "www"))
  let resetSeen = $state<string | null>(localStorage.getItem(RESET_SEEN_KEY))
  const shown = $derived(view ? banners({ view, sites: [site], tab: pageState.status?.kind === "status" ? pageState.status.tab : null,
    account: pageState.account, access: pageState.access, private: pageState.private, resetSeen }) : [])
  const banner = $derived<Banner | undefined>(shown[0])
  const strip = $derived(pageState.status?.kind === "status" ? stripLine(i18n, features, pageState.status.health.filter(row => row.site === site)) : null)
  const access = $derived(pageState.access ?? { www: true, music: true, browserMenu: true })
  const recentButton = $derived(pageState.agreed && device?.recentAdds !== false)
  const signInUrl = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F"
  // Gather tabs' row (UI-POP-35): its button, Enter while nothing has focus, and the line's one action.
  const gatherReady = $derived(settings !== null && isOn(settings, "gather") && pageState.agreed && held("gather") === null)
  let choosing = $state(false)
  $effect(() => { if (gatherReady) untrack(() => { void gatherRow.refresh() }) })
  async function gather(retry?: string) {
    choosing = false
    const answer = await gatherRow.gather(retry)
    if (answer?.action?.kind === "choose") choosing = true
  }
  function gatherKey(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.defaultPrevented || event.repeat || sheet !== null || site !== "www" || !gatherReady || gatherRow.running) return
    const focused = document.activeElement
    if (focused && focused !== document.body) return
    event.preventDefault()
    void gather()
  }
  const actionLabels = { undo: "toast_action_undo", retry: "toast_action_try_again", choose: "toast_action_choose", "sign-in": "toast_action_sign_in",
    "open-youtube": "picker_openYouTube" } as const satisfies Record<GatherLineAction["kind"], Parameters<typeof i18n.message>[0]>
  function gatherAct(action: GatherLineAction) {
    switch (action.kind) {
      case "undo": void gatherRow.undo(action.id); break
      case "retry": void gather(action.id); break
      case "choose": choosing = true; break
      case "sign-in": page.open(signInUrl); break
      case "open-youtube": page.open("https://www.youtube.com/"); break
    }
  }

  function select(next: Site) {
    chosenSite = next
    try { localStorage.setItem(SITE_KEY, next) } catch {}
  }
  function held(feature: PageFeatureId): Held | null {
    return settings ? heldReason(feature, settings, pageState.agreed, access) : null
  }
  function giveAccess(feature: PageFeatureId) {
    const reason = held(feature)
    const request = reason === "browser-menu" ? page.backend.access.requestCombined({ music: false, browserMenu: true })
      : page.backend.access.request(accessSite(feature))
    void request.then(() => pageState.refreshAccess())
  }
  const refusal = (answer: Extract<FeatureSettingAnswer, { kind: "refused" }>) => {
    switch (answer.reason) {
      case "site-access": return i18n.message("pop_switchRefused_site_access")
      case "browser-menu-permission": return i18n.message("pop_switchRefused_browser_menu_permission")
      case "sync-full": return i18n.message("pop_switchRefused_sync_full")
      case "update-needed": return i18n.message("pop_switchRefused_update_needed")
      default: return i18n.message("pop_switchFailed")
    }
  }
  async function toggle(feature: PageFeatureId, next: boolean) {
    if (next && !pageState.agreed) { sheet = { kind: "consent", feature }; return }
    const answer = await pageState.switchFeature(feature, next)
    if (next && answer.kind === "confirmed" && pageState.settings && needsMusicChoice(pageState.settings, feature)) {
      page.openSettings(feature === "music-keys" ? "feature-music-keys" : "feature-music-actions")
    }
    const { [feature]: _, ...rest } = lines
    lines = answer.kind === "refused" ? { ...rest, [feature]: { text: refusal(answer), tone: "destructive" } }
      : feature === "shortcuts" && next && answer.limitedMusic ? { ...rest, shortcuts: { text: i18n.message("access_musicShortcutsDenied"), tone: "warning" } } : rest
  }
  async function pause() {
    pausing = true
    const answer = await page.backend.call("ui.pause", { paused: !pageState.paused })
    pausing = false
    const { ["auto-add"]: _, ...rest } = lines
    lines = answer.kind === "answered" && answer.result.kind === "paused" ? rest : { ...rest, "auto-add": { text: i18n.message("pop_pauseFailed"), tone: "destructive" } }
    await pageState.refreshStatus()
  }
  function act(action: BannerAction, shownBanner: Banner) {
    switch (action) {
      case "review": page.openFirstRun(); break
      case "give-access": if (shownBanner.kind === "access") void page.backend.access.request(shownBanner.site).then(() => pageState.refreshAccess()); break
      case "sign-in": page.open(signInUrl); break
      case "open-youtube": page.open("https://www.youtube.com/"); break
      case "details": page.openSettings("everywhere"); break
      case "show": page.openSettings("feature-auto-add"); break
      case "switch-account": page.open("https://www.youtube.com/channel_switcher"); break
      case "discard": void page.backend.call("ui.discardUnclaimed", {}); break
      case "ok":
        if (shownBanner.kind === "claimed") void page.backend.call("ui.claimSeen", { acct: shownBanner.notice.acct as AccountKey })
        if (shownBanner.kind === "reset") { resetSeen = shownBanner.id; try { localStorage.setItem(RESET_SEEN_KEY, shownBanner.id) } catch {} }
        break
    }
  }
  function name(feature: PageFeatureId) { return features.featureOf(feature).name }
  function line(feature: PageFeatureId) {
    const own = lines[feature]
    if (own) return own
    if (feature === "gather" && gatherReady && gatherRow.line) return { text: gatherRow.line.text, tone: gatherRow.line.tone === "failure" ? "destructive" as const : "muted" as const }
    const health = pageState.status?.kind === "status" ? pageState.status.health.find(row => row.feature === feature && row.site === site) : undefined
    const text = healthLine(i18n, health)
    if (text) return { text, tone: "warning" as const }
    if (feature === "shortcuts" && settings && site === "www" && held(feature) === null && shortcutsMusicHeld(settings, access)) return { text: i18n.message("firstRun_finish_alsoOnMusicHeld"), tone: "muted" as const }
    return null
  }
  const summaryFacts = $derived(settings ? { settings, setup: pageState.setup, account: pageState.accountName(), signedIn: pageState.signedIn,
    paused: pageState.paused, os: page.platform.os, title: (id: Parameters<typeof pageState.title>[0]) => pageState.title(id) } : null)
</script>

<svelte:window onkeydown={gatherKey} />

{#snippet gatherAction()}
  {#if gatherRow.line?.action && !lines.gather}
    {@const action = gatherRow.line.action}
    <Button variant="link" size="sm" disabled={gatherRow.running} onclick={() => gatherAct(action)}>{i18n.message(actionLabels[action.kind])}</Button>
  {/if}
{/snippet}

<div class="bg-background text-foreground relative flex max-h-[600px] min-h-[420px] w-[360px] flex-col" data-popup>
  <header class="header-line relative flex h-[58px] shrink-0 items-center gap-2.5 px-3">
    <Mark src={markSrc} size={28} />
    <span class="text-[15px] font-semibold tracking-[-0.01em]">{i18n.message("extShortName")}</span>
    <span class="min-w-0 flex-1">
      {#if pageState.agreed}
        {#if pageState.account === null || pageState.labelReading}
          <span aria-label={i18n.message("pop_readingAccount")} class="bg-muted block h-4 w-24 rounded motion-safe:animate-pulse"></span>
        {:else if pageState.acct}
          {#snippet who()}
            {@const label = pageState.label()}
            {@const name = pageState.accountName()}
            {#if label?.avatar}<img src={label.avatar} alt="" class="size-5 shrink-0 rounded-full" />{:else}<Glyph glyph={userGlyph} class="text-muted-foreground size-4 shrink-0" />{/if}
            <!-- The name never shrinks, so the @handle gives up its room first. The name is cut only when it alone is too long. -->
            <span class="flex min-w-0 gap-1.5" title={label?.handle ? `${name} ${label.handle}` : name}>
              <span class="max-w-full shrink-0 truncate font-medium">{name}</span>
              {#if label?.handle}<span class="text-muted-foreground min-w-0 truncate">{label.handle}</span>{/if}
            </span>
          {/snippet}
          {#if menuable}
            <button bind:this={menuButton} type="button" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={i18n.message("pop_showSetupFor")}
              class="hover:bg-muted focus-visible:ring-ring/40 -ml-1 flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-[12.5px] outline-none focus-visible:ring-3"
              onclick={() => { menuOpen = !menuOpen }}>{@render who()}<Glyph glyph={chevronDownGlyph} class="text-muted-foreground size-3.5 shrink-0" /></button>
          {:else}
            <span class="flex min-w-0 items-center gap-1.5 text-[12.5px]">{@render who()}</span>
          {/if}
        {/if}
      {/if}
    </span>
    {#if recentButton}
      <Button variant="ghost" size="sm" aria-label={i18n.message("pop_recentAdds")} onclick={() => { sheet = { kind: "recent" } }}><Glyph glyph={clockGlyph} /></Button>
    {/if}
    <Button variant="ghost" size="sm" aria-label={i18n.message("pop_openSettings")} onclick={() => page.openSettings()}><Glyph glyph={gearGlyph} /></Button>
  </header>

  <div role="status" aria-atomic="true">
    {#if warning}
      {@const shownWarning = warning}
      <div class="bg-warning-soft flex items-center gap-2 px-3 py-2 text-[12.5px]">
        {#if shownWarning.kind === "service"}
          <span>{i18n.message(shownWarning.repeat ? "pop_serviceReport" : "pop_serviceMissing")}</span>
        {:else}
          <div class="min-w-0 flex-1">
            <p>{i18n.message("pop_unverified")}</p>
            {#if shownWarning.step === "connection"}<p>{i18n.message("pop_filesConfirmed")}</p>
            {:else if shownWarning.step === "files"}<p>{i18n.message("pop_registrationConfirmed")}</p>{/if}
            {#if shownWarning.reload}<p>{i18n.message("pop_reloadWarning")}</p>{/if}
          </div>
          <div class="flex flex-col">
            {#if shownWarning.reload}
              <Button variant="link" size="sm" disabled={checking} onclick={() => check("reload", shownWarning.target)}>{i18n.message("toast_action_reload")}</Button>
              <Button variant="link" size="sm" disabled={checking} onclick={stopCheck}>{i18n.message("recovery_cancel")}</Button>
            {:else}
              <Button variant="link" size="sm" disabled={checking} onclick={() => check("retry", shownWarning.target)}>{i18n.message("pop_retry")}</Button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
  {#if strip && !warning}
    <div class="border-warning-border bg-warning-soft flex items-center gap-2 border-b px-3 py-2 text-[12.5px]" role="status" data-strip>
      <Glyph glyph={triangleAlertGlyph} class="text-warning size-4 shrink-0" />
      <span class="min-w-0 flex-1">{strip}</span>
      <Button variant="link" size="sm" onclick={() => page.openSettings("diagnostics")}>{i18n.message("strip_details")}</Button>
    </div>
  {/if}

  <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
    {#if pageState.view?.kind === "unavailable"}
      <p class="text-muted-foreground text-sm">{i18n.message("shell_unavailable")}</p>
    {:else if view}
      {#if pageState.agreed && settings?.queueButton.on && settings.queueButton.links && pageState.access?.browserMenu}
        {#await page.backend.call("ui.playingQueue", {}) then link}
          {#if link.kind === "answered" && link.result}
            {@const initial = link.result}
            {#await styled(import("./QueueLink.svelte")) then { default: QueueLink }}
              <QueueLink {pageState} {initial} />
            {/await}
          {/if}
        {/await}
      {/if}
      {#if banner}
        {#await styled(import("../components/BannerCard.svelte")) then { default: Card }}
          <Card {banner} {i18n} account={pageState.accountName()} accountOf={acct => pageState.accountName(acct as AccountKey)} when={at => relativeTime(i18n, at)} onaction={act} />
        {/await}
      {/if}
      {#if banner?.kind !== "newer-version"}
        <SiteTabs selected={site} opened={openedOn} labels={{ www: i18n.message("site_www"), music: i18n.message("site_music") }} panel="popup-panel" onselect={select} />
        <div id="popup-panel" role="tabpanel">
          {#if site === "www" && settings && summaryFacts}
            {#if pageState.agreed && openedOn === "www"}
              {#await styled(import("./ThisVideo.svelte")) then { default: ThisVideo }}
                <div class="mb-3"><ThisVideo {pageState} onsave={save} /></div>
              {/await}
            {/if}
            {#if pageState.agreed && !pageState.private && openedOn === "www"}
              {#key pageState.tabAccount}
                {#await page.backend.call("ui.queueRecovery", { action: "read" }) then recovery}
                  {#if recovery.kind === "answered" && recovery.result?.enabled}
                    {@const initial = recovery.result}
                    {#await styled(import("../components/QueueRecovery.svelte")) then { default: QueueRecovery }}
                      <QueueRecovery {pageState} {initial} />
                    {/await}
                  {/if}
                {/await}
              {/key}
            {/if}
            <ul class="bg-card rounded-xl border" aria-label={i18n.message("site_www")}>
              {#each wwwRows as feature (feature)}
                {@const reason = held(feature)}
                {@const shownLine = line(feature)}
                <FeatureRow {feature} name={name(feature)} summary={summary(i18n, feature, summaryFacts)} on={isOn(settings, feature)}
                  held={reason ? i18n.message(heldMessage[reason]) : null} line={shownLine?.text ?? null} lineTone={shownLine?.tone}
                  disabled={!pageState.editable} unfoldable={pageState.agreed && ["auto-add", "shortcuts", "quick-save", "gather"].includes(feature)}
                  lineAction={feature === "gather" ? gatherAction : undefined} onswitch={next => toggle(feature, next)}>
                  {#snippet heldAction()}
                    {#if reason === "site-access" || reason === "browser-menu"}
                      <Button size="sm" variant="link" onclick={() => giveAccess(feature)}>{i18n.message(reason === "browser-menu" ? "held_allow" : "held_giveAccess")}</Button>
                    {/if}
                  {/snippet}
                  {#snippet action()}
                    {#if reason === null && feature === "auto-add" && isOn(settings, feature) && pageState.agreed && !pageState.private}
                      <Button size="sm" variant="outline" pending={pausing} onclick={pause}>{i18n.message(pageState.paused ? "pop_resume" : "pop_pause")}</Button>
                    {:else if feature === "gather" && gatherReady}
                      <Button size="sm" variant="outline" pending={gatherRow.running} disabled={!pageState.editable} onclick={() => gather()}>{i18n.message("gather_button")}</Button>
                    {/if}
                  {/snippet}
                  {#snippet details()}
                    {#await styled(import("../features/FeatureDetails.svelte")) then { default: Details }}
                      <Details {pageState} {feature} variant="popup" />
                    {/await}
                  {/snippet}
                </FeatureRow>
              {/each}
            </ul>
            {#if choosing && gatherReady && pageState.acct}
              {#await styled(import("../features/DestinationChooser.svelte")) then { default: Chooser }}
                <div class="mt-2" data-gather-chooser>
                  <Chooser {pageState} destination={{ kind: "gather" }} label={i18n.message("gatherOpt_playlistLabel")} opened
                    purpose={{ kind: "gather", accountName: pageState.accountName() }} onchosen={() => { void gather() }} />
                </div>
              {/await}
            {/if}
          {:else if site === "music"}
            {#await styled(import("./MusicTab.svelte")) then { default: Music }}
              <Music {pageState} {features} lines={{ ...lines, "music-actions": line("music-actions") ?? undefined, "music-keys": line("music-keys") ?? undefined }} ontoggle={toggle} ongiveaccess={giveAccess} onsave={save} />
            {/await}
          {/if}
        </div>
      {/if}
    {/if}
  </div>

  {#if menuOpen && menuable}
    {#await styled(import("./AccountMenu.svelte")) then { default: Menu }}
      <Menu {pageState} onmanage={() => page.openSettings("accounts")} onopen={url => page.open(url)}
        onclose={restore => { menuOpen = false; if (restore) menuButton?.focus() }} />
    {/await}
  {/if}

  {#if sheet?.kind === "consent"}
    {#await styled(import("./ConsentSheet.svelte")) then { default: Consent }}
      <Consent {pageState} feature={sheet.feature} name={name(sheet.feature)} onclose={() => { sheet = null }} />
    {/await}
  {:else if sheet?.kind === "save"}
    {#await styled(import("./SaveSheet.svelte")) then { default: Sheet }}
      <Sheet {pageState} target={sheet.target} onclose={() => { sheet = null }} />
    {/await}
  {:else if sheet?.kind === "recent" && pageState.acct}
    {#await styled(import("./RecentAddsSheet.svelte")) then { default: Recent }}
      <Recent {pageState} acct={pageState.acct} onclose={() => { sheet = null }} />
    {/await}
  {/if}
</div>

<style>
  .header-line::after {
    content: ""; position: absolute; inset: auto 0 0; height: 1px;
    background: linear-gradient(90deg, var(--brand-teal), var(--brand-violet)); opacity: .55;
  }
</style>
