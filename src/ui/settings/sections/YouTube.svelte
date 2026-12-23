<script lang="ts">
  import { onDestroy, untrack } from "svelte"
  import Button from "../../components/Button.svelte"
  import Switch from "../../components/Switch.svelte"
  import PercentField from "../../components/PercentField.svelte"
  import KeyRecorder from "../../keys/KeyRecorder.svelte"
  import { createKeySettingsClient } from "../../keys/client"
  import { keyRecorderText, keyTargetName, presetNoKey } from "../../keys/text"
  import FeatureDetails from "../../features/FeatureDetails.svelte"
  import type { createFeatureCopy } from "../../onboarding/features"
  import type { PageState } from "../../lib/page-state.svelte"
  import FeatureSwitchCard from "../FeatureSwitchCard.svelte"
  import QueueRecovery from "../../components/QueueRecovery.svelte"
  import OptionSwitch from "../OptionSwitch.svelte"
  import CornerOption from "../CornerOption.svelte"
  import { GatherRow } from "../../lib/gather.svelte"
  import { shortcutsMusicHeld } from "../../lib/held"

  // Settings › YouTube (UI-SET-10).
  let { pageState, features }: { pageState: PageState; features: ReturnType<typeof createFeatureCopy> } = $props()
  const { i18n, backend, platform } = untrack(() => pageState.page)
  const settings = $derived(pageState.settings)
  const keyText = keyRecorderText(i18n)
  const keys = createKeySettingsClient({ backend, platform, commands: untrack(() => pageState.page.commands), text: keyText, chooser: { open: async () => {} } })
  // "Last gather: …", with Undo while it's offered (UI-SET-24).
  const gatherRow = new GatherRow(untrack(() => pageState.page))
  onDestroy(() => { keys.dispose(); gatherRow.dispose() })
  const gatherOn = $derived(settings?.gather.on === true && pageState.agreed)
  $effect(() => { if (gatherOn) untrack(() => { void gatherRow.refresh() }) })
  let pctFailed = $state(false)
  async function defaultPct(value: number) {
    pctFailed = false
    const answer = await backend.change({ kind: "default-percentage", value })
    pctFailed = answer.kind !== "confirmed"
  }
  async function resume() {
    await backend.call("ui.pause", { paused: false })
    await pageState.refreshStatus()
  }
  const browser = platform.browser === "firefox" ? "Firefox" : "Chrome"
  // Also on YouTube Music (YM-PS-1, YM-PS-2): its click asks for YouTube Music access, and a denial leaves it off (FT-52).
  const uid = $props.id()
  const access = $derived(pageState.access ?? { www: true, music: true, browserMenu: true })
  const musicHeld = $derived(settings ? shortcutsMusicHeld(settings, access) : false)
  let musicLine = $state<string | null>(null)
  async function alsoOnMusic(value: boolean) {
    if (!settings) return
    const answer = await backend.changeFeatureSetting({ kind: "shortcuts-music", value }, settings)
    await pageState.refreshAccess()
    musicLine = answer.kind === "refused" ? i18n.message(answer.reason === "site-access" ? "access_musicShortcutsDenied" : "pop_switchFailed") : null
  }
  let queueFailed = $state(false)
  let notifications = $state(false)
  let notificationFailed = $state(false)
  const linksEnabled = $derived(settings?.queueButton.on && settings.queueButton.links && access.browserMenu)
  $effect(() => {
    if (!linksEnabled || pageState.private) return
    let current = true
    void backend.access.queueNotifications?.().then(enabled => { if (current) notifications = enabled })
    return () => { current = false }
  })
  async function toggleNotifications(value: boolean) {
    notifications = await backend.access.queueNotifications?.(value) ?? false
    notificationFailed = notifications !== value
  }
  async function queueLinks(value: boolean) {
    if (!settings) return
    const answer = await backend.changeFeatureSetting({ kind: "queue-links", value }, settings)
    await pageState.refreshAccess()
    queueFailed = answer.kind !== "confirmed"
  }
  function giveMusicAccess() {
    void backend.access.request("music").then(() => pageState.refreshAccess())
  }
</script>

{#if settings}
  <div class="flex flex-col gap-4">
    <FeatureSwitchCard {pageState} {features} feature="auto-add">
      {#if pageState.paused}
        <p class="mb-3 text-[13.5px]">{i18n.message("summary_autoAdd_paused")} <Button size="sm" variant="link" onclick={resume}>{i18n.message("pop_resume")}</Button></p>
      {/if}
      {#if pageState.acct}<h4 class="mb-2 text-[13.5px] font-medium">{i18n.message("set_thisAccount", { account: pageState.accountName() })}</h4>{/if}
      <FeatureDetails {pageState} feature="auto-add" variant="settings" />
      <h4 class="mt-4 mb-2 text-[13.5px] font-medium">{i18n.message("set_forEveryAccount")}</h4>
      <PercentField value={settings.autoAdd.pct} label={i18n.message("set_defaultPct")} start={i18n.message("autoAdd_goal_start")} full={i18n.message("autoAdd_goal_full")} onsave={defaultPct} />
      {#if pctFailed}<p role="status" class="text-destructive text-[12.5px]">{i18n.message("option_failed")}</p>{/if}
      <OptionSwitch {pageState} field="autoAdd.feedback" checked={settings.autoAdd.feedback} label={i18n.message("set_feedback")} />
      <OptionSwitch {pageState} field="autoAdd.toolbarTick" checked={settings.autoAdd.toolbarTick} label={i18n.message("set_tick")} />
      <OptionSwitch {pageState} field="autoAdd.toolbarPaused" checked={settings.autoAdd.toolbarPaused} label={i18n.message("set_pausedMark")} note={i18n.message("set_pausedMarkNote")} />
    </FeatureSwitchCard>
    <FeatureSwitchCard {pageState} {features} feature="shortcuts">
      <FeatureDetails {pageState} feature="shortcuts" variant="settings" />
      <div class="mt-3 flex flex-col gap-1">
        {#await keys.ready then}
          <KeyRecorder controller={keys.recorder({ kind: "picker" })} text={keyText} title={i18n.message("shortcuts_pickerKey")} showTitle
            note={presetNoKey(i18n, settings, { kind: "picker" }, platform.os)} targetName={target => keyTargetName(i18n, keys.settings(), target)} os={platform.os} {browser} />
        {/await}
        <div class="flex items-start justify-between gap-4 py-1.5 text-[13.5px]">
          <span>{i18n.message("shortcuts_alsoMusic")}
            {#if !settings.musicSection}<span id="{uid}-music" class="text-muted-foreground block text-[12.5px]">{i18n.message("held_musicOff")}</span>
            {:else if musicHeld}<span id="{uid}-music" class="text-warning block text-[12.5px]">{i18n.message("held_siteAccess")}
              <Button size="sm" variant="link" onclick={giveMusicAccess}>{i18n.message("held_giveAccess")}</Button></span>{/if}
            {#if musicLine}<span role="status" class="text-destructive block text-[12.5px]">{musicLine}</span>{/if}</span>
          <Switch checked={settings.shortcuts.music} held={musicHeld} label={i18n.message("shortcuts_alsoMusic")}
            describedby={!settings.musicSection || musicHeld ? `${uid}-music` : undefined}
            disabled={!settings.shortcuts.on || !settings.musicSection || !pageState.editable} onchange={alsoOnMusic} />
        </div>
        <OptionSwitch {pageState} field="shortcuts.feedback" checked={settings.shortcuts.feedback} label={i18n.message("set_feedback")} />
        <p class="text-muted-foreground text-[12.5px]">{i18n.message("shortcuts_whereKeysWork")}</p>
      </div>
    </FeatureSwitchCard>
    <FeatureSwitchCard {pageState} {features} feature="quick-save">
      <FeatureDetails {pageState} feature="quick-save" variant="settings" />
      <OptionSwitch {pageState} field="quickSave.shortsShelves" checked={settings.quickSave.shortsShelves} label={i18n.message("set_qsShorts")} />
      <OptionSwitch {pageState} field="quickSave.feedback" checked={settings.quickSave.feedback} label={i18n.message("set_feedback")} />
    </FeatureSwitchCard>
    <FeatureSwitchCard {pageState} {features} feature="queue-button">
      <p class="text-muted-foreground text-[12.5px]">{i18n.message("playingQueue_help")}</p>
      <div class="flex items-start justify-between gap-4 py-1.5 text-[13.5px]">
        <span>{i18n.message("playingQueue_links")}
          {#if queueFailed}<span role="status" class="text-destructive block text-[12.5px]">{i18n.message("option_failed")}</span>{/if}
        </span>
        <Switch checked={settings.queueButton.links === true && access.browserMenu} label={i18n.message("playingQueue_links")}
          disabled={!settings.queueButton.on || !pageState.editable} onchange={queueLinks} />
      </div>
      {#if linksEnabled && !pageState.private}
        <div class="flex items-center justify-between gap-3 py-2 text-sm">
          <span>{i18n.message("playingQueue_notifications")}
            {#if notificationFailed}<span role="status" class="text-muted-foreground block text-[12.5px]">{i18n.message(notifications ? "option_failed" : "playingQueue_badge")}</span>{/if}
          </span>
          <Switch checked={notifications} label={i18n.message("playingQueue_notifications")} disabled={!pageState.editable} onchange={toggleNotifications} />
        </div>
      {/if}
      <CornerOption {pageState} value={settings.queueButton.corner} />
      <OptionSwitch {pageState} field="queueButton.feedback" checked={settings.queueButton.feedback} label={i18n.message("set_feedback")} />
    </FeatureSwitchCard>
    {#if pageState.agreed && !pageState.private}<QueueRecovery {pageState} settings />{/if}
    <FeatureSwitchCard {pageState} {features} feature="watch-button">
      <OptionSwitch {pageState} field="watchButton.shorts" checked={settings.watchButton.shorts} label={i18n.message("set_wbShorts")} />
      <OptionSwitch {pageState} field="watchButton.feedback" checked={settings.watchButton.feedback} label={i18n.message("set_feedback")} note={i18n.message("set_wbFeedbackNote")} />
    </FeatureSwitchCard>
    <FeatureSwitchCard {pageState} {features} feature="card-menu">
      <OptionSwitch {pageState} field="cardMenu.keepLinkMenu" checked={settings.cardMenu.keepLinkMenu} label={i18n.message("set_cmLinks")} />
    </FeatureSwitchCard>
    <FeatureSwitchCard {pageState} {features} feature="browser-menu">
      <p class="text-muted-foreground mb-1 text-[12.5px]">{i18n.message("set_bmLine")}</p>
      <OptionSwitch {pageState} field="browserMenu.feedback" checked={settings.browserMenu.feedback} label={i18n.message("set_feedback")} />
    </FeatureSwitchCard>
    <FeatureSwitchCard {pageState} {features} feature="gather">
      <FeatureDetails {pageState} feature="gather" variant="settings" />
      <OptionSwitch {pageState} field="gather.feedback" checked={settings.gather.feedback} label={i18n.message("set_feedback")} note={i18n.message("set_gatherFeedbackNote")} />
      {#if gatherOn && gatherRow.line}
        {@const action = gatherRow.line.action}
        <p class="mt-2 text-[12.5px]" role="status" data-gather-line>{gatherRow.line.text}
          {#if action?.kind === "undo"}<Button size="sm" variant="link" disabled={gatherRow.running} onclick={() => gatherRow.undo(action.id)}>{i18n.message("toast_action_undo")}</Button>{/if}</p>
      {/if}
      <p class="text-muted-foreground mt-2 text-[12.5px]">{i18n.message("set_gatherKeys")}</p>
      <a class="text-primary mt-1 block text-[12.5px] hover:underline" href="https://github.com/karimelgazar/gathertube" target="_blank" rel="noreferrer">{i18n.message("set_gatherCredit")}</a>
    </FeatureSwitchCard>
  </div>
{/if}
