import type { Job, JobData, JobOf, RouteId } from "../shared/contracts"
import { isPageJobResultFor } from "../shared/contracts/page"
import type { PageJobData, PageJobResult } from "../shared/contracts/page"
import { isVideoId } from "../shared/model/validation"
import type { PlaylistId, VideoId } from "../shared/model/validation"
import type { Answers, Ask, Envelope, PageStatus, Reply, Song } from "./command"
import { checksOf, tables } from "./record"
import type { CheckSite, Status } from "./record"

/** The check ran and didn't hold. */
export class Miss extends Error {}
/** The check couldn't run, so nothing is known. */
export class Skip extends Error {}
/** The run can't go on. Cleanup still follows. */
export class Halt extends Error {}
/** The page refused a request because the account changed, so the request never left. */
class Refused extends Halt {}

/** What the run still has to undo. It outlives the page, so a crash leaves a trail that the next visit can finish. */
export type Journal = {
  site: CheckSite
  /** A digest, to recognise the account without storing it. */
  account: string
  /** Titles of playlists whose creation YouTube never confirmed. */
  titles: string[]
  /** `deleting` means one delete went out. It is never sent twice. `seen` means YouTube listed the playlist before that. */
  playlists: { id: PlaylistId; deleting: boolean; seen: boolean }[]
  song: ({ videoId: VideoId } & Song) | null
}
export type Tab = {
  /** Opens the address in the run's own tab, which it opens again if it was closed, and waits for the new page. */
  go(url: string): Promise<PageStatus>
  ask(envelope: Envelope): Promise<Reply>
}
export type Deps = {
  site: CheckSite
  tab: Tab
  journal: { read(): Journal | null; write(journal: Journal | null): void }
  /** Shows the account's name and handle and settles when the person presses the test-account button, or something else. */
  confirm(account: JobData<JobOf<"accountLabel">>): Promise<boolean>
  report(key: string, status: Status, note: string): void
  stopped(): boolean
  /** Whether the browser warned that the extension slowed a page (Q-PERF-64). */
  slowed(): boolean
  digest(account: string): Promise<string>
  title(): string
  now(): number
  sleep(ms: number): Promise<void>
}
export type Outcome = { results: Record<string, Status>; finished: number; problem: string | null }

const likeNames: Record<Song["like"], string> = { LIKE: "liked", DISLIKE: "disliked", INDIFFERENT: "not liked" }
const homes: Record<CheckSite, string> = { www: "https://www.youtube.com/", music: "https://music.youtube.com/" }
/** YouTube's playlist lists lag behind a write. */
const listLag = 45_000
export const video = (id: string): VideoId => {
  if (!isVideoId(id)) throw new Error("Invalid video ID")
  return id
}
/** The videos the playlist lists are read for: YouTube's first upload, and a song. The lists don't depend on them. */
export const probes: Record<CheckSite, VideoId> = { www: video("jNQXAC9IVRw"), music: video("lYBUbBu4W08") }
const byHand = "Open YouTube's playlists page and delete every playlist whose name starts with “Perchling live check”."

export type Run = Awaited<ReturnType<typeof openRun>>["run"]

/** Starts on the home page, which plays nothing and leaves the watch history alone until the person confirms the account. */
async function openRun(deps: Deps) {
  const { site, tab, now } = deps
  const probe = probes[site]
  let cleaning = false
  const results: Record<string, Status> = Object.fromEntries(checksOf(site).map(key => [key, "not run" as const]))
  let acct = ""
  let song: VideoId | null = null
  let title: string | null = null
  let noisy = false
  const created: PlaylistId[] = []

  function report(key: string, status: Status, note = "") {
    results[key] = status
    deps.report(key, status, note)
  }
  function pinned(status: PageStatus) {
    if (!status.signedIn || !status.acct) throw new Halt("Nobody is signed in on this site. Sign in to the test account and start again.")
    if (acct && status.acct !== acct) throw new Halt("The signed-in account changed during the run.")
    return status.acct
  }
  async function go(url: string): Promise<PageStatus> {
    const status = await tab.go(url).catch(() => {
      throw new Halt("The page didn't load. Keep the check's tab open and visible.")
    })
    pinned(status)
    return status
  }
  async function ask<A extends Ask>(request: A): Promise<Answers[A["do"]]> {
    const reply = await tab.ask({ ask: request, acct, grant: { playlists: created, title, song } }).catch(() => ({ ok: false as const, why: "error" as const }))
    if (reply.ok) return reply.value as Answers[A["do"]]
    if (reply.why === "account") throw new Refused("The signed-in account changed during the run.")
    throw new Halt("The page stopped answering. Keep the check's tab open and leave it alone.")
  }

  const first = await tab.go(homes[site]).catch(() => {
    throw new Halt("The page didn't load.")
  })
  acct = pinned(first)

  const journal: Journal = { site, account: await deps.digest(acct), titles: [], playlists: [], song: null }
  const save = () => deps.journal.write(journal.titles.length || journal.playlists.length || journal.song ? journal : null)

  /** Asks until the answer holds. Only for reads. */
  async function until<T>(look: () => Promise<T | null | undefined | false>, ms: number, missed: string): Promise<T> {
    const end = now() + ms
    for (;;) {
      if (!cleaning && deps.stopped()) throw new Halt("Stopped.")
      const found = await look()
      if (found !== null && found !== undefined && found !== false) return found
      if (now() >= end) throw new Miss(missed)
      await deps.sleep(1_000)
    }
  }
  async function send<J extends Job>(job: J, route?: RouteId, chosen = false): Promise<{ result: PageJobResult<J>; sent: boolean }> {
    const reply = await ask({ do: "job", job, ...(route ? { route } : {}), chosen })
    noisy ||= reply.noise
    const { result, sent } = reply
    if (!isPageJobResultFor(job, result)) throw new Miss("The answer has the wrong shape.")
    if (!result.ok && result.reason === "accountChanged") throw new Halt("The signed-in account changed during the run.")
    return { result, sent }
  }
  /** Sends a job YouTube must refuse. YouTube shows its own error toast for some, which no job of a working product meets. */
  async function refusal<J extends Job>(job: J): Promise<PageJobResult<J>> {
    const before = noisy
    const { result } = await send(job)
    noisy = before
    return result
  }
  /** The job's data, if it succeeded and through the forced route. */
  async function data<J extends Job>(job: J, route?: RouteId, chosen = false): Promise<PageJobData<J>> {
    const { result } = await send(job, route, chosen)
    if (!result.ok) throw new Miss(failure(result))
    if (route && result.route !== route) throw new Miss("Another route answered.")
    return result.data
  }
  async function check(key: string, work: () => Promise<void>): Promise<void> {
    if (!(key in results)) throw new Error("Unknown check")
    if (deps.stopped()) throw new Halt("Stopped.")
    deps.report(key, "not run", "Running…")
    try {
      await work()
      report(key, "pass")
    } catch (error) {
      if (error instanceof Skip) report(key, "not run", error.message)
      else {
        // A stopped check learned nothing. Any other end of the run counts against the check it hit.
        report(key, error instanceof Halt && deps.stopped() ? "not run" : "fail", error instanceof Miss || error instanceof Halt ? error.message : "The check broke.")
        if (!(error instanceof Miss)) throw error
      }
    }
  }
  /** Runs `work` for every route the product ships for a job, so a new route is checked without a change here. */
  async function each(kind: Job["kind"], work: (route: RouteId) => Promise<void>): Promise<void> {
    for (const route of tables[site][kind]) await check(`${site}.${kind}.${route.id}`, () => work(route.id))
  }

  /** Creates a private playlist. The journal knows its title before the request leaves and its ID once YouTube confirms. */
  async function create(route?: RouteId): Promise<{ id: PlaylistId; title: string }> {
    const name = deps.title()
    title = name
    journal.titles.push(name)
    save()
    const forget = () => {
      journal.titles = journal.titles.filter(other => other !== name)
      save()
    }
    try {
      const { result, sent } = await send({ kind: "create", title: name, privacy: "PRIVATE" }, route)
      if (result.ok) {
        journal.playlists.push({ id: result.data.playlistId, deleting: false, seen: false })
        created.push(result.data.playlistId)
      }
      if (result.ok || !sent) forget()
      if (!result.ok) throw new Miss(failure(result))
      if (route && result.route !== route) throw new Miss("Another route answered.")
      return { id: result.data.playlistId, title: name }
    } catch (error) {
      if (error instanceof Refused) forget()
      throw error
    } finally {
      title = null
    }
  }
  const rows = async (videoId: VideoId) => {
    const { result } = await send({ kind: "membership", videoId })
    return result.ok ? result.data : null
  }
  /** Deletes one of this run's playlists once and waits until YouTube no longer lists it. */
  async function drop(id: PlaylistId): Promise<void> {
    const entry = journal.playlists.find(playlist => playlist.id === id)
    if (!entry || !created.includes(id)) throw new Error("Not this run's playlist")
    let deleted = false
    if (!entry.deleting) {
      entry.seen ||= await until(async () => (await rows(probe))?.some(row => row.id === id), listLag, "").catch(error => {
        if (error instanceof Miss) return false
        throw error
      })
      entry.deleting = true
      save()
      const answer = await ask({ do: "deletePlaylist", playlistId: id }).catch(error => {
        if (error instanceof Refused) {
          entry.deleting = false
          save()
        }
        throw error
      })
      deleted = answer.deleted
      if (!answer.sent) {
        entry.deleting = false
        save()
        throw new Miss("The delete request couldn't be sent.")
      }
    }
    // A list that never showed the playlist proves nothing by leaving it out.
    if (!deleted && !entry.seen) throw new Miss("YouTube didn't confirm the deletion.")
    await until(async () => (await rows(probe))?.every(row => row.id !== id), listLag, "YouTube still lists a deleted playlist.")
    journal.playlists = journal.playlists.filter(playlist => playlist !== entry)
    save()
  }

  /** Remembers a song's like and library state before the run changes it. */
  async function borrow(videoId: VideoId): Promise<Song> {
    song = videoId
    const before = await ask({ do: "song", videoId })
    if (!before) throw new Skip("The song's like and library state couldn't be read, so it stays untouched.")
    if (!journal.song) {
      journal.song = { videoId, ...before }
      save()
    }
    return before
  }
  const songIs = (videoId: VideoId, wanted: Partial<Song>, ms = 15_000) =>
    until(
      async () => {
        const state = await ask({ do: "song", videoId })
        return state !== null && (wanted.like === undefined || state.like === wanted.like) && (wanted.inLibrary === undefined || state.inLibrary === wanted.inLibrary)
      },
      ms,
      "YouTube Music didn't take the change."
    )
  async function restoreSong(): Promise<void> {
    const before = journal.song
    if (!before) return
    const { videoId, like, inLibrary } = before
    song = videoId
    const state = await ask({ do: "song", videoId })
    if (!state) throw new Miss("The song's like and library state couldn't be read.")
    if (state.like !== like) await send({ kind: "like", endpoint: likeOf(videoId, like) })
    await songIs(videoId, { like })
    // Liking a song can add it to the library, so the library goes last.
    await ask({ do: "restoreLibrary", videoId, inLibrary })
    await songIs(videoId, { like, inLibrary })
    journal.song = null
    save()
    await toastsGone()
  }
  /** YouTube Music queues its toasts for likes and library changes, 5 s each, and the last ones would land in the next job. */
  async function toastsGone(): Promise<void> {
    const end = now() + 30_000
    for (let clear = 0; clear < 3 && now() < end;) {
      clear = (await ask({ do: "toast" })) ? 0 : clear + 1
      await deps.sleep(1_000)
    }
  }

  /** Undoes everything the journal names. It sends each request once and passes only what a later read confirms. */
  async function cleanUp(old?: Journal): Promise<void> {
    cleaning = true
    if (old) {
      if (old.account !== journal.account) throw new Halt("This isn't the account the unfinished run used.")
      Object.assign(journal, structuredClone(old))
      created.push(...old.playlists.map(playlist => playlist.id))
    }
    const wrote = journal.titles.length + journal.playlists.length + created.length > 0 || journal.song !== null || song !== null
    if (!wrote) return
    deps.report("cleanup", "not run", "Running…")
    const problems: string[] = []
    const attempt = async (work: () => Promise<void>, instruction: string) => {
      try {
        await work()
      } catch {
        if (!problems.includes(instruction)) problems.push(instruction)
      }
    }
    await attempt(async () => {
      await go(homes[site])
    }, "Sign in to the test account again and press “Finish cleanup” on this page.")
    if (!problems.length) {
      const before = journal.song
      if (before) await attempt(restoreSong, `In YouTube Music, open the song this check played and put it back to ${likeNames[before.like]} and ${before.inLibrary ? "in" : "not in"} the library.`)
      for (const name of [...journal.titles]) {
        await attempt(async () => {
          const found = await until(async () => (await rows(probe))?.find(row => row.title === name), listLag, "Not listed")
          created.push(found.id)
          journal.playlists.push({ id: found.id, deleting: false, seen: true })
          journal.titles = journal.titles.filter(other => other !== name)
          save()
        }, byHand)
      }
      for (const { id } of [...journal.playlists]) await attempt(() => drop(id), byHand)
    }
    report("cleanup", problems.length ? "fail" : "pass", problems.join(" "))
  }

  return {
    results,
    cleanUp,
    report,
    noisy: () => noisy,
    run: {
      site,
      get account() {
        return acct
      },
      go,
      ask,
      until,
      send,
      refusal,
      data,
      check,
      each,
      create,
      drop,
      rows,
      borrow,
      songIs,
      restoreSong,
      sleep: deps.sleep
    }
  }
}

export function likeOf(videoId: VideoId, status: Song["like"]): JobOf<"like">["endpoint"] {
  return { likeEndpoint: { status, target: { videoId } } } as unknown as JobOf<"like">["endpoint"]
}
/** Only YouTube's own status codes reach the note, never a value that could name something. */
export function failure(result: { reason: string; status?: string; http?: number }): string {
  const status = result.status && /^[A-Z_]{1,60}$/.test(result.status) ? ` ${result.status}` : ""
  return `The job failed: ${result.reason}${status}${result.http ? ` (HTTP ${result.http})` : ""}.`
}

/** One site's run, from reading the account's name to the cleanup that follows every exit. */
export async function runSite(deps: Deps, start: string, plan: (run: Run, name: string) => Promise<void>): Promise<Outcome> {
  let opened: Awaited<ReturnType<typeof openRun>> | undefined
  let problem: string | null = null
  const explain = (error: unknown) => (error instanceof Halt || error instanceof Miss ? error.message : "The live check broke.")
  try {
    if (deps.journal.read()) throw new Halt("An earlier run left something behind. Finish its cleanup first.")
    opened = await openRun(deps)
    const label = await opened.run.data({ kind: "accountLabel" })
    if (!label.name) throw new Miss("The account has no name to show.")
    if (!(await deps.confirm(label))) throw new Halt("Stopped before any write.")
    await opened.run.go(start)
    await plan(opened.run, label.name)
    if (!opened.noisy() && !deps.slowed()) opened.report("quietness", "pass")
  } catch (error) {
    problem = explain(error)
  }
  if (!opened) return { results: Object.fromEntries(checksOf(deps.site).map(key => [key, "not run"])), finished: deps.now(), problem }
  if (opened.noisy()) opened.report("quietness", "fail", "A YouTube popup or toast appeared during a job.")
  else if (deps.slowed()) opened.report("quietness", "fail", "The browser warned that the live check slowed the page.")
  try {
    await opened.cleanUp()
  } catch (error) {
    opened.report("cleanup", "fail", explain(error))
  }
  return { results: opened.results, finished: deps.now(), problem }
}

/** Finishes the cleanup of a run that ended with its page. True once nothing is left. */
export async function finishCleanup(deps: Deps): Promise<{ done: boolean; problem: string | null }> {
  try {
    const old = deps.journal.read()
    if (!old) return { done: true, problem: null }
    const opened = await openRun(deps)
    const label = await opened.run.data({ kind: "accountLabel" })
    if (!(await deps.confirm(label))) return { done: false, problem: "Stopped before any write." }
    await opened.cleanUp(old)
    return { done: opened.results.cleanup === "pass", problem: null }
  } catch (error) {
    return { done: false, problem: error instanceof Halt || error instanceof Miss ? error.message : "The cleanup broke." }
  }
}
