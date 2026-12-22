<script lang="ts">
  import { onMount, untrack } from "svelte"
  import type { QueueAction, QueuePopup } from "../../shared/contracts/queue-routing"
  import type { PageState } from "../lib/page-state.svelte"
  import Button from "../components/Button.svelte"

  let { pageState }: { pageState: PageState } = $props()
  const { i18n, backend } = untrack(() => pageState.page)
  let current = $state.raw<QueuePopup | null>(null)
  let pending = $state(false)
  const result = $derived(current?.result)
  const messages = {
    none: "playingQueue_none", silent: "playingQueue_silent", changed: "playingQueue_changed", refused: "playingQueue_refused",
    "undo-failed": "playingQueue_undoFailed", added: "queueButton_added", accounts: "playingQueue_accounts"
  } as const
  const risks = { now: "playingQueue_now", duplicate: "playingQueue_duplicate", partial: "playingQueue_partial" } as const
  async function act(action?: Exclude<QueueAction, "start">) {
    if (pending) return
    pending = true
    const response = await backend.call("ui.playingQueue", current && action !== undefined ? { answer: { token: current.token, action } } : {})
    current = response.kind === "answered" ? response.result : null
    pending = false
  }
  onMount(() => { void act() })
</script>

{#if result && result.kind !== "removed"}
  <section class="bg-muted flex flex-col gap-2 rounded-xl p-3 text-sm" aria-label={i18n.message("playingQueue_add")}>
    {#if result.kind === "choose"}
      <p>{i18n.message(result.silent ? "playingQueue_missing" : "playingQueue_choose")}</p>
      {#each result.choices as item, index}
        <Button variant="outline" {pending} onclick={() => act(index)}>
          {i18n.message("playingQueue_choice", { title: item.title, state: i18n.message(item.playing ? "playingQueue_playing" : "playingQueue_paused"),
            window: i18n.number(item.windowId), tab: i18n.number(item.tab) })}
        </Button>
      {/each}
    {:else if result.kind === "confirm"}
      <p>{i18n.message(risks[result.risk])}</p>
      <Button {pending} onclick={() => act("again")}>{i18n.message(result.risk === "partial" ? "playingQueue_anyway" : "playingQueue_again")}</Button>
    {:else if result.kind === "uncertain"}
      <p>{i18n.message(result.present ? "playingQueue_present" : "playingQueue_uncertain")}</p>
      <Button {pending} onclick={() => act("check")}>{i18n.message("playingQueue_check")}</Button>
      <Button variant="outline" {pending} onclick={() => act("again")}>{i18n.message("playingQueue_anyway")}</Button>
    {:else}
      <p>{i18n.message(messages[result.kind])}</p>
      {#if result.kind === "silent" || result.kind === "none"}
        <Button {pending} onclick={() => act("scan")}>{i18n.message("playingQueue_check")}</Button>
      {:else if result.kind === "accounts"}
        {#each result.accounts as account, index}
          <Button variant="outline" {pending} onclick={() => act(index)}>
            {account ? pageState.label(account)?.name || pageState.accountName(account) + " " + i18n.number(index + 1) : i18n.message("playingQueue_out")}
          </Button>
        {/each}
      {:else if result.kind === "added" && result.undo}
        <Button {pending} onclick={() => act("undo")}>{i18n.message("toast_action_undo")}</Button>
      {/if}
    {/if}
    <Button size="sm" variant="ghost" {pending} onclick={() => act("cancel")}>{i18n.message("picker_cancel")}</Button>
  </section>
{/if}
