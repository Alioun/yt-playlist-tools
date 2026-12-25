import type { Envelope, PageStatus, Reply } from "./command"
import { agentFile, askEvent } from "./command"
import type { Tab } from "./run"

type Script = { id: string; js: string[]; matches: string[]; runAt: "document_start"; world: "MAIN"; persistAcrossSessions: boolean }
/** The browser calls the check makes. */
export type TabBrowser = {
  windows: { create(options: { url: string; focused: boolean }): Promise<{ tabs?: { id?: number }[] } | undefined> }
  tabs: { get(id: number): Promise<unknown>; update(id: number, change: { url: string; active: boolean }): Promise<unknown> }
  scripting: {
    registerContentScripts(scripts: Script[]): Promise<void>
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>
    executeScript(injection: { target: { tabId: number }; world: "MAIN"; func: typeof deliver; args: [string, string] }): Promise<{ result?: unknown }[]>
  }
}
export const origins = ["https://www.youtube.com/*", "https://music.youtube.com/*"]
const script = "livecheck"
const loadLimit = 45_000
const statusLimit = 3_000
/** Longer than any product job may take. */
const askLimit = 90_000

/** Runs inside YouTube, so it can use nothing from this file. */
function deliver(event: string, envelope: string): Promise<unknown> {
  return new Promise(respond => {
    document.dispatchEvent(new CustomEvent(event, { detail: { envelope: JSON.parse(envelope), respond: (reply: unknown) => respond(JSON.stringify(reply)) } }))
  })
}

/** Opens the run's own window and talks to the agent in it. The agent is registered only while `work` runs. */
export async function withTab<T>(browser: TabBrowser, sleep: (ms: number) => Promise<void>, work: (tab: Tab) => Promise<T>): Promise<T> {
  let id: number | undefined
  let page: string | undefined
  async function send(envelope: Envelope, limit: number): Promise<Reply> {
    if (id === undefined) throw new Error("No tab")
    const answer = browser.scripting.executeScript({ target: { tabId: id }, world: "MAIN", func: deliver, args: [askEvent, JSON.stringify(envelope)] })
    const late = sleep(limit).then(() => {
      throw new Error("No answer")
    })
    const [frame] = await Promise.race([answer, late])
    if (typeof frame?.result !== "string") throw new Error("No answer")
    return JSON.parse(frame.result) as Reply
  }
  async function status(): Promise<PageStatus | undefined> {
    const reply = await send({ ask: { do: "status" }, acct: null, grant: { playlists: [], title: null, song: null } }, statusLimit).catch(() => undefined)
    return reply?.ok ? (reply.value as PageStatus) : undefined
  }
  const tab: Tab = {
    async go(url) {
      const open =
        id !== undefined &&
        (await browser.tabs.get(id).then(
          () => true,
          () => false
        ))
      if (open && id !== undefined) await browser.tabs.update(id, { url, active: true })
      else id = (await browser.windows.create({ url, focused: true }))?.tabs?.[0]?.id
      for (let waited = 0; waited < loadLimit; waited += 500) {
        await sleep(500)
        const now = await status()
        if (now?.ready && now.page !== page) {
          page = now.page
          return now
        }
      }
      throw new Error("The page didn't load")
    },
    ask: envelope => send(envelope, askLimit)
  }
  const unregister = () => browser.scripting.unregisterContentScripts({ ids: [script] }).catch(() => {})
  await unregister()
  await browser.scripting.registerContentScripts([{ id: script, js: [agentFile], matches: origins, runAt: "document_start", world: "MAIN", persistAcrossSessions: false }])
  try {
    return await work(tab)
  } finally {
    await unregister()
  }
}
