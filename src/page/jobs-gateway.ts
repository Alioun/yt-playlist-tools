import { isJob, isJobFailureFor, pageShapeOutline, supportsJob } from "../shared/contracts"
import type { BreakageSignal, DiagnosticVocabulary, Job, JobFailure, JobId, JobOf, ProbeReport, Site, WatchId } from "../shared/contracts"
import { isPageJobResultFor } from "../shared/contracts/page"
import type { PageJobResult } from "../shared/contracts/page"
import { readRoutes, readVocabulary } from "./read-port"
import type { PageReads } from "./read-gateway"
import { field } from "./read-parsers"
import { accountLabelRoute, requestWatches, vocabularyFor } from "./gateway/port"
import type { GatewayRequestPort, HandlerRoute, PageUiRoute, RequestRoute, RequestSpec, RouteTable } from "./gateway/port"
import { createLanes, systemClock } from "./gateway/lanes"
import type { GatewayClock, JobScope } from "./gateway/lanes"
import { createAccountGuard } from "./gateway/account"
import { requestFor, isWrite, needsAccount } from "./gateway/requests"
import { attempt } from "./gateway/attempt"
import { requestAnswer } from "./gateway/answers"
import type { AnswerStep, OwnedRead, ParsedJob } from "./gateway/answers"
import { answerFailure, parseLabel } from "./parsers/playlists"
import type { Jobs, JobContext } from "./jobs-port"

export type TargetReadId = "videoInfo" | "channelOf" | "itemInfo"
const targetReads: readonly TargetReadId[] = ["videoInfo", "channelOf", "itemInfo"]

/** What the jobs half lends a site's own jobs. */
export type SiteJobsHost = {
  readonly reads: PageReads
  readonly clock: GatewayClock
  readonly lanes: ReturnType<typeof createLanes>
  readonly guard: ReturnType<typeof createAccountGuard>
  /** The gateway's rule for which refusals count as breakage, so page jobs and playlist requests share it. */
  rejects(failure: JobFailure): boolean
  signal(kind: BreakageSignal["kind"], route: RequestRoute | PageUiRoute | HandlerRoute, job: JobId, raw?: unknown): void
}
/** The jobs a site answers from the page: a pointed card's reads, and the page jobs on its page port. */
export type SiteJobs = {
  /** The read's data, or undefined to leave the job to its request routes. */
  read(job: JobOf<TargetReadId>, target: Element | undefined): unknown
  /** The answer to one of the site's page jobs, or undefined for any other job. */
  run(job: Job, target: Element | undefined, budget: number | undefined): Promise<PageJobResult> | undefined
  /** Whether the page has the handler a watch names, or undefined for a watch the site's page port doesn't own. */
  present(id: WatchId): boolean | undefined
  dispose(): void
}
/** What one site brings to the gateway: its route table and its own jobs, so each jobs file bundles only its site's. */
export type SiteGateway = {
  readonly id: Site
  readonly table: RouteTable
  /** Whether the site holds its page port. */
  readonly paged: boolean
  /** How the site reads `ownedPlaylists`, on YouTube only. */
  readonly owned?: OwnedRead
  jobs(host: SiteJobsHost): SiteJobs
}

/**
 * The jobs half of the gateway (G42): requests, the site's own jobs and the probe. It runs on the read half's port
 * and pinned identity, so a jobs file that loads after an account switch still answers `accountChanged`.
 */
export function createJobsGateway(options: { site: SiteGateway; reads: PageReads; requests?: GatewayRequestPort; accountMenu?: () => unknown; clock?: GatewayClock; now?: () => number }): Jobs {
  const { reads } = options
  const { page } = reads
  const { id: site, table } = options.site
  const now = options.now ?? Date.now
  const clock = options.clock ?? { ...systemClock, now }
  const lanes = createLanes(clock)
  const vocabulary: DiagnosticVocabulary = options.requests || options.site.paged ? vocabularyFor(table) : readVocabulary
  const lastPrivacy = new Map<string, "PRIVATE" | "UNLISTED" | "PUBLIC" | undefined>()
  const guard = createAccountGuard(page, reads.account ?? undefined)
  let disposed = false

  function stamp(): number {
    try {
      const at = now()
      return Number.isSafeInteger(at) && at >= 0 ? at : 0
    } catch {
      return 0
    }
  }
  function requestSignal(kind: BreakageSignal["kind"], route: RequestRoute | PageUiRoute | HandlerRoute, job: JobId, raw?: unknown, at = lanes.requestedAt("app-state") ?? stamp()): void {
    if (disposed) return
    reads.emit({
      site,
      feature: null,
      job,
      route: route.id,
      kind,
      watchId: route.watchId,
      shape: kind === "unrecognised" ? pageShapeOutline(raw, vocabulary.schemaKeys) : null,
      clientVersion: null,
      pageType: "other",
      count: 1,
      firstSeen: at,
      lastSeen: at
    })
  }
  /** A refusal is breakage when YouTube calls our own request wrong, or turns a signed-in page away. */
  function rejects(failure: JobFailure): boolean {
    const { http } = failure
    return failure.reason === "failed" && failure.status !== "STATUS_PLAYLIST_NOT_FOUND" && (http === 400 || http === 404 || ((http === 401 || http === 403) && reads.account?.signedIn === true))
  }
  const siteJobs = options.site.jobs({ reads, clock, lanes, guard, rejects, signal: requestSignal })
  async function send(job: Job, spec: RequestSpec, scope: JobScope): Promise<AnswerStep> {
    const candidates = table[job.kind].filter((route): route is RequestRoute => route.kind === "request")
    const fail = (failure: JobFailure): AnswerStep => ({ kind: "failure", failure })
    const check = () => guard.check(needsAccount(job)) ?? (!scope.active || disposed ? { ok: false as const, reason: "unconfirmed" as const } : null)
    for (let index = 0; index < candidates.length; index++) {
      const route = candidates[index]
      if (!route) continue
      const blocked = check()
      if (blocked) return fail(blocked)
      const port = options.requests
      if (!port) return fail({ ok: false, reason: "unavailable" })
      let present = false
      try {
        present = port.has(route.via)
      } catch {
        requestSignal("threw", route, job.kind, undefined, scope.askedAt)
      }
      if (!present) {
        requestSignal("missing", route, job.kind, undefined, scope.askedAt)
        continue
      }
      const result = await attempt({
        port,
        route,
        spec,
        scope,
        clock,
        context: { check, notice: kind => requestSignal(kind, route, job.kind, undefined, scope.askedAt), observe: body => guard.observe(body) },
        observe: body => guard.observe(body)
      })
      const changed = guard.check(needsAccount(job))
      if (changed) return fail(changed)
      if (result.kind === "timeout") requestSignal("timeout", route, job.kind, undefined, scope.askedAt)
      if (!scope.active || disposed) return fail({ ok: false, reason: "unconfirmed" })
      if (result.kind === "blocked") return fail(result.failure)
      if (result.kind === "not-sent") {
        requestSignal(result.cause === "missing" ? "missing" : "threw", route, job.kind, undefined, scope.askedAt)
        continue
      }
      if (result.kind === "lost" || result.kind === "timeout") {
        if (result.kind === "lost") requestSignal("threw", route, job.kind, undefined, scope.askedAt)
        if (isWrite(job)) return fail({ ok: false, reason: "unconfirmed" })
        continue
      }
      const { http, body } = result.answer
      const identityFailure = guard.response(needsAccount(job), body, site === "music" || (job.kind !== "membership" && job.kind !== "playlists" && job.kind !== "ownedPlaylists"))
      if (identityFailure) return fail(identityFailure)
      const failure = answerFailure(http, body, spec.path === "browse/edit_playlist")
      const correlatedBatch = job.kind === "addBatch" && http >= 200 && http < 300 && field(body, "error") === undefined && Array.isArray(field(body, "playlistEditResults"))
      if (failure && !(correlatedBatch && failure.reason === "failed" && failure.status === "STATUS_FAILED")) {
        if (rejects(failure)) requestSignal("rejected", route, job.kind, undefined, scope.askedAt)
        return fail(failure)
      }
      return { kind: "answer", answer: result.answer, route, fallback: index > 0 }
    }
    return fail({ ok: false, reason: "unavailable" })
  }
  async function requestJob(job: Job, scope: JobScope): Promise<PageJobResult> {
    const blocked = guard.check(needsAccount(job))
    if (blocked) return blocked
    const location = reads.read("location", job.kind)
    const first = requestFor(job, typeof field(location, "pathname") === "string" && String(field(location, "pathname")).startsWith("/shorts/"))
    if (!first) return { ok: false, reason: "failed" }
    let parsed: ParsedJob
    let fallback: RequestRoute | undefined
    try {
      parsed = await requestAnswer({
        site,
        job,
        first,
        async send(spec) {
          const step = await send(job, spec, scope)
          if (step.kind === "answer" && step.fallback) fallback = step.route
          return step
        },
        privacy: lastPrivacy,
        unrecognised: (route, body) => requestSignal("unrecognised", route, job.kind, body, scope.askedAt),
        ...(options.site.owned ? { owned: options.site.owned } : {})
      })
    } catch {
      return { ok: false, reason: isWrite(job) ? "unconfirmed" : "unavailable" }
    }
    const changed = guard.check(needsAccount(job))
    if (changed) return changed
    if (!scope.active || disposed) return { ok: false, reason: "unconfirmed" }
    if (parsed.kind === "failure") return parsed.failure
    const result = { ok: true, data: parsed.data, route: parsed.route.id }
    if (isPageJobResultFor(job, result)) {
      if (fallback) requestSignal("fell-back", fallback, job.kind, undefined, scope.askedAt)
      return result
    }
    requestSignal("unrecognised", parsed.route, job.kind, undefined, scope.askedAt)
    return { ok: false, reason: isWrite(job) ? "unconfirmed" : "unavailable" }
  }

  return {
    vocabulary,
    async run<J extends Job>(job: J, ctx?: JobContext): Promise<PageJobResult<J>> {
      try {
        if (disposed || !isJob(job) || !supportsJob(site, job.kind)) return { ok: false, reason: "unavailable" }
        if (isTargetRead(job)) {
          const data = siteJobs.read(job, ctx?.target)
          const result: unknown = isJobFailureFor(job, data) ? data : { ok: true, data, route: readRoutes[job.kind] }
          if (isPageJobResultFor<J>(job, result)) return result
        }
        const pageJob = siteJobs.run(job, ctx?.target, ctx?.budget)
        if (pageJob) {
          const result = await pageJob
          return isPageJobResultFor<J>(job, result) ? result : { ok: false, reason: "unavailable" }
        }
        if (!table[job.kind].some(route => route.kind === "request")) return { ok: false, reason: "unavailable" }
        const blocked = guard.check(needsAccount(job))
        if (blocked) return blocked
        // A page read skips the lane, so a label the page shows never waits behind a playlist request.
        const label = job.kind === "accountLabel" ? parseLabel(options.accountMenu?.()) : undefined
        const result: unknown = label?.name.trim() ? { ok: true, data: label, route: accountLabelRoute.id } : await lanes.run("playlist", scope => requestJob(job, scope), ctx?.budget)
        return isPageJobResultFor<J>(job, result) ? result : { ok: false, reason: "unavailable" }
      } catch {
        return { ok: false, reason: "unavailable" }
      }
    },
    async probe(): Promise<ProbeReport> {
      return {
        site,
        entries: vocabulary.watchIds.map(id => {
          const transport = Object.entries(requestWatches).find(([, watch]) => watch === id)
          const handled = disposed ? undefined : siteJobs.present(id)
          let found = false
          if (handled !== undefined) found = handled
          else if (transport) {
            const via = transport[0]
            if (via === "command" || via === "signed" || via === "plain" || via === "music") {
              try {
                found = !disposed && options.requests?.has(via) === true
              } catch {}
            }
          } else found = !disposed && reads.present(id)
          return { id, present: found }
        })
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      siteJobs.dispose()
      lanes.dispose()
      lastPrivacy.clear()
    }
  }
}

function isTargetRead(job: Job): job is JobOf<TargetReadId> {
  return (targetReads as readonly string[]).includes(job.kind)
}
