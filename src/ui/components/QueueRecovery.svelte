<script lang="ts">
  import { onMount, untrack } from "svelte"
  import type { RecoveryRequest, RecoveryView } from "../../shared/contracts/queue-recovery"
  import type { PageState } from "../lib/page-state.svelte"
  import Switch from "./Switch.svelte"
  import Button from "./Button.svelte"

  let { pageState, settings = false, initial = null }: { pageState: PageState; settings?: boolean; initial?: RecoveryView | null } = $props()
  const { backend, i18n } = untrack(() => pageState.page)
  const uid = $props.id()
  let view = $state.raw<RecoveryView | null>(untrack(() => initial))
  let pending = $state(false)
  let error = $state(false)
  let message = $state("")
  const status = {
    unsupported: "queueRecovery_limit", unavailable: "queueRecovery_unavailable", partial: "queueRecovery_partial",
    waiting: "queueRecovery_waiting", saved: "queueRecovery_saved", restored: "queueRecovery_restored"
  } as const
  function failed() {
    if (!settings) {
      if (view?.enabled) message = i18n.message("queueRecovery_unavailable")
      view = null
    }
    error = true
  }
  async function act(request: RecoveryRequest) {
    if (pending) return
    pending = true
    error = false
    message = ""
    try {
      if (request.action === "enable" && request.value && pageState.access?.www === false) {
        const granted = await backend.access.request("www")
        await pageState.refreshAccess()
        if (!granted) return failed()
      }
      const answer = await backend.call("ui.queueRecovery", request)
      if (answer.kind !== "answered" || !answer.result) return failed()
      view = answer.result
      if (view.status !== "ready") message = i18n.message(status[view.status])
    } catch {
      failed()
    } finally {
      pending = false
    }
  }
  onMount(() => {
    if (!view) void act({ action: "read" })
    else if (view.status !== "ready") message = i18n.message(status[view.status])
  })
  function time(seconds: number) {
    return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0")
  }
</script>

{#if settings}
  <section class="bg-card rounded-2xl border p-4 sm:p-5" aria-labelledby="{uid}-title">
    <div class="flex items-start justify-between gap-4">
      <h3 id="{uid}-title" class="min-w-0 text-[15px] font-semibold">{i18n.message("queueRecovery_enable")}</h3>
      <Switch class="min-h-6" checked={view?.enabled === true} label={i18n.message("queueRecovery_enable")} describedby="{uid}-terms"
        disabled={!view || pending || !pageState.editable} onchange={value => act({ action: "enable", value })} />
    </div>
    <div id="{uid}-terms" class="text-muted-foreground mt-2 max-w-[65ch] space-y-2 text-[13.5px] leading-relaxed">
      <p>{i18n.message("queueRecovery_help")}</p>
      <p>{i18n.message("queueRecovery_privacy")}</p>
      <p>{i18n.message("queueRecovery_limit")}</p>
    </div>
    {#if view?.enabled}
      <div class="mt-4 flex items-start justify-between gap-4 border-t pt-4 text-[13.5px]">
        <div class="min-w-0">
          {i18n.message("queueRecovery_signedOut")}
          <p id="{uid}-shared" class="text-muted-foreground mt-1 max-w-[65ch] text-[12.5px] leading-relaxed">{i18n.message("queueRecovery_shared")}</p>
        </div>
        <Switch class="min-h-6" checked={view.signedOut} label={i18n.message("queueRecovery_signedOut")} describedby="{uid}-shared"
          disabled={pending || !pageState.editable} onchange={value => act({ action: "signed-out", value })} />
      </div>
    {/if}
    <p role="status" class="text-destructive text-[13px]">{error ? i18n.message(view ? "option_failed" : "queueRecovery_readFailed") : ""}</p>
  </section>
{:else if view?.enabled}
  <details class="bg-card mb-3 rounded-xl border px-3 text-[13px] leading-relaxed">
    <summary class="cursor-pointer py-3 font-medium focus-visible:outline-offset-2">{i18n.message("queueRecovery_heading")}</summary>
    {#if view.verified}
      {@const ref = view.saveRef}
      {#if ref}
        <Button size="sm" variant="outline" {pending} onclick={() => act({ action: "save", ref })}>{i18n.message("queueRecovery_save")}</Button>
      {/if}
      <p role="status" class="text-muted-foreground">{message}</p>
      {#each view.rows as row (row.ref)}
        {@const date = i18n.date(row.saved, { dateStyle: "medium", timeStyle: "short" })}
        <section class="my-3 space-y-2 border-t pt-3" aria-label={i18n.message("queueRecovery_when",{date})}>
          <h4 class="font-medium">{i18n.message("queueRecovery_when",{date})}</h4>
          {#if row.copy}
            {@const current = row.copy.current}
            {#if current}
              {#if "outside" in current}<p>{current.outside}</p>{/if}
              <p class="tabular-nums">
                {"index" in current
                  ? i18n.message("queueRecovery_entry", { index: i18n.number(current.index + 1), time: time(current.seconds) })
                  : i18n.message("queueRecovery_outside", { time: time(current.seconds) })}
              </p>
            {/if}
            <ol class="max-h-32 list-inside list-decimal overflow-y-auto overscroll-contain tabular-nums">
              {#each row.copy.order as id, i}
                <li class:font-semibold={current && "index" in current && current.index === i}>{id}</li>
              {/each}
            </ol>
          {:else}<p>{i18n.message("queueRecovery_missing")}</p>{/if}
          {#if row.stale && row.copy}<p class="text-warning">{i18n.message("queueRecovery_partial")}</p>{/if}
          <div class="flex flex-wrap gap-3">
            {#if row.copy}
              <Button size="sm" variant="outline" {pending} onclick={() => act({ action: row.stale ? "check-older" : "check", ref: row.ref, revision: row.revision })}>
                {i18n.message(row.stale ? "queueRecovery_checkOlder" : "queueRecovery_check")}
              </Button>
            {/if}
            <Button size="sm" variant="ghost" {pending} aria-label={i18n.message("queueRecovery_forgetLabel",{date})}
              onclick={() => act({ action: "forget", ref: row.ref, revision: row.revision })}>{i18n.message("queueRecovery_forget")}</Button>
          </div>
        </section>
      {:else}
        <p class="my-3">{i18n.message("queueRecovery_empty")}</p>
      {/each}
      {#if view.rows.length}<p class="text-muted-foreground mb-3">{i18n.message("queueRecovery_forgetHelp")}</p>{/if}
    {:else}
      <p class="text-muted-foreground mb-3">{i18n.message("queueRecovery_verify")}</p>
    {/if}
  </details>
{:else if error && message}
  <p role="status">{message}</p>
{/if}
