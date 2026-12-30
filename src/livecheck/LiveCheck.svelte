<script lang="ts">
  import Button from "../ui/components/Button.svelte"
  import { checkSites, combine, exportHalf } from "./record"
  import type { CheckSite, Results, Status } from "./record"
  import type { Hooks, LiveCheck } from "./start"

  let { live }: { live: LiveCheck } = $props()

  const names: Record<CheckSite, string> = { www: "YouTube", music: "YouTube Music" }
  const colors: Record<Status, string> = { pass: "text-success", fail: "text-destructive", "not run": "text-muted-foreground" }

  let running = $state<CheckSite | null>(null)
  let stopping = $state(false)
  let question = $state<{ name: string; handle?: string; answer: (yes: boolean) => void } | null>(null)
  let rows = $state<Record<CheckSite, { key: string; status: Status; note: string }[]>>({ www: [], music: [] })
  let results = $state<Partial<Record<CheckSite, Results>>>({})
  let finished = $state<Partial<Record<CheckSite, number>>>({})
  let messages = $state<Partial<Record<CheckSite, string>>>({})
  let left = $state(Object.fromEntries(checkSites.map(site => [site, live.pending(site) !== null])) as Record<CheckSite, boolean>)

  const half = $derived(exportHalf({
    version: live.version, commit: live.commit, browser: live.browser, browserVersion: live.browserVersion,
    // The record is as old as its older site run.
    finished: Math.min(...checkSites.map(site => finished[site] ?? Date.now())), results }))

  function answer(yes: boolean) {
    question?.answer(yes)
    question = null
  }
  function stop() {
    stopping = true
    answer(false)
  }
  const hooksFor = (site: CheckSite): Hooks => ({
    confirm: ({ name, handle }) => stopping ? Promise.resolve(false) : new Promise(resolve => { question = { name, handle, answer: resolve } }),
    stopped: () => stopping,
    report(key, status, note) {
      const row = rows[site].find(entry => entry.key === key)
      if (row) Object.assign(row, { status, note })
      else rows[site].push({ key, status, note })
    }
  })
  async function start(site: CheckSite, work: (hooks: Hooks) => Promise<string>) {
    running = site
    stopping = false
    rows[site] = []
    delete results[site]
    delete finished[site]
    messages[site] = ""
    try {
      messages[site] = await work(hooksFor(site))
    } catch (error) {
      messages[site] = error instanceof Error ? error.message : "The live check broke."
    }
    left[site] = live.pending(site) !== null
    question = null
    running = null
  }
  const check = (site: CheckSite) => start(site, async hooks => {
    const outcome = await live.run(site, hooks)
    results[site] = outcome.results
    finished[site] = outcome.finished
    rows[site] = Object.entries(outcome.results).map(([key, status]) => ({ key, status, note: rows[site].find(row => row.key === key)?.note ?? "" }))
    const passed = Object.values(outcome.results).filter(status => status === "pass").length
    return [outcome.problem, `${passed} of ${Object.keys(outcome.results).length} checks passed.`].filter(Boolean).join(" ")
  })
  const finish = (site: CheckSite) => start(site, async hooks => {
    const { done, problem } = await live.finish(site, hooks)
    return problem ?? (done ? "The cleanup is done. Run the check again for a full result." : "The cleanup couldn't be confirmed.")
  })
  function forget(site: CheckSite) {
    live.forget(site)
    left[site] = false
    messages[site] = ""
  }
  function download() {
    if (typeof half === "string") return
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(half, null, 2)}\n`], { type: "application/json" }))
    const link = Object.assign(document.createElement("a"), { href: url, download: `live-check-${half.version}-${half.browser}.json` })
    link.click()
  }
</script>

<svelte:window onbeforeunload={event => { if (running) event.preventDefault() }} />

<main class="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-10 text-sm">
  <header class="flex flex-col gap-2">
    <h1 class="text-2xl font-semibold">Perchling live check</h1>
    <p class="max-w-prose">
      Use a test account, turn Perchling itself off, and keep the window this page opens visible. A run creates private playlists, changes one song's like and library state, and undoes both. Finish one browser before you start the other.
    </p>
    <p class="text-sm text-muted-foreground tabular-nums">
      Version {live.version}, {live.commit ? `commit ${live.commit.slice(0, 9)}` : "uncommitted changes"}, {live.browser === "chrome" ? "Chrome" : "Firefox"} {live.browserVersion ?? "of unknown version"}
    </p>
  </header>

  {#if live.incognito}
    <p role="alert" class="text-destructive">The live check doesn't run in private windows. Open it in a normal window.</p>
  {:else}
    {#each checkSites as site (site)}
      <section aria-labelledby="{site}-title" class="flex flex-col gap-3">
        <h2 id="{site}-title" class="text-lg font-semibold">{names[site]}</h2>
        {#if left[site] && running !== site}
          <div class="flex flex-col gap-3 rounded-lg border border-warning-border bg-warning-soft p-4">
            <p>An earlier run left something in the test account. Finish its cleanup before the next run.</p>
            <div class="flex flex-wrap gap-2">
              <Button disabled={running !== null} onclick={() => finish(site)}>Finish cleanup</Button>
              <Button variant="outline" disabled={running !== null} onclick={() => forget(site)}>I cleaned up by hand</Button>
            </div>
          </div>
        {/if}
        <div class="flex flex-wrap gap-2">
          <Button disabled={left[site] || (running !== null && running !== site)} pending={running === site} onclick={() => check(site)}>Check {names[site]}</Button>
          {#if running === site}<Button variant="outline" disabled={stopping} onclick={stop}>{stopping ? "Stopping…" : "Stop the check"}</Button>{/if}
        </div>
        <div role="alert">
          {#if running === site && question}
            <div class="flex flex-col items-start gap-3 rounded-lg border border-warning-border bg-warning-soft p-4">
              <p>Signed in as <strong class="break-words">{question.name}{question.handle ? ` (${question.handle})` : ""}</strong>. The check will write to this account.</p>
              {#if !question.handle}<p>YouTube gave no handle. Another account can have the same name, so check in YouTube that this is the right one.</p>{/if}
              <Button onclick={() => answer(true)}>This is my test account</Button>
            </div>
          {/if}
          {#each rows[site].filter(row => row.key === "cleanup" && row.status === "fail") as row (row.key)}
            <p class="rounded-lg bg-destructive-soft p-4 text-destructive">The cleanup couldn't be confirmed. {row.note}</p>
          {/each}
        </div>
        <p role="status">{messages[site] ?? ""}</p>
        {#if rows[site].length}
          <ul class="divide-y divide-border rounded-lg border border-border bg-card">
            {#each rows[site] as row (row.key)}
              <li class="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2 text-sm" data-check={row.key} data-status={row.status}>
                <span class="w-14 shrink-0 font-medium {colors[row.status]}">{row.status}</span>
                <span class="min-w-0 break-all font-mono text-[13px]">{row.key}</span>
                {#if row.note}<span class="basis-full text-muted-foreground sm:pl-18">{row.note}</span>{/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}

    <section aria-labelledby="export-title" class="flex flex-col items-start gap-3">
      <h2 id="export-title" class="text-lg font-semibold">Export</h2>
      <p id="export-state" role="status">
        {typeof half === "string" ? half : `All ${Object.keys(combine(results)).length} checks passed. Merge this file with the other browser's.`}
      </p>
      <Button disabled={typeof half === "string" || running !== null} aria-describedby="export-state" onclick={download}>Export {live.browser === "chrome" ? "Chrome" : "Firefox"} results</Button>
    </section>
  {/if}
</main>
