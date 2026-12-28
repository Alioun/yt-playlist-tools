import { features, type MusicControl, type HealthDependencies } from "../../shared/features/registry"
import type { FeatureStatus, TabFeature } from "../../shared/contracts/tab-view"
import type { BreakageKind, JobId } from "../../shared/contracts/vocabulary"
import type { Settings } from "../../shared/model/types"
import { diagnosticOnly, missingCommand, type MonitorJournal, type MonitorRecord } from "../store/monitor-session"
import type { AnchorObservation, EnabledMonitorFeature, HealthFacts, JobRoutes, MonitorStatus, RouteFact } from "./ports"
import { MONITOR_CANNOT_MEASURE, MONITOR_MIN_LINKS, MONITOR_RECOGNISED_RATIO, MONITOR_SETTLE_MS } from "./thresholds"

export function anchorMissing(observation: AnchorObservation): boolean {
  if (observation.kind === "not-applicable" || !observation.visible || observation.observedAt < observation.navigationAt + MONITOR_SETTLE_MS) return false
  if (observation.kind === "player-bar") return observation.requiredHere && !observation.present
  return observation.relevant && observation.distinctMainLinks >= MONITOR_MIN_LINKS && observation.recognised < observation.distinctMainLinks * MONITOR_RECOGNISED_RATIO
}
function actionEnabled(feature: EnabledMonitorFeature, action: MusicControl): boolean {
  if (feature.id === "music-actions") return action !== "picker" && feature.options.buttons[action]
  if (feature.id === "music-keys") return action !== "bar" && feature.options.keys[action] !== null
  return feature.id === "any-tab-keys" && (action === "save" || action === "like")
}
function dependencies(feature: EnabledMonitorFeature, facts: HealthFacts): HealthDependencies | undefined {
  const health = features.find(row => row.id === feature.id)?.health[facts.site]
  if (!health) return
  if (feature.id !== "gather") return health
  const required: readonly JobId[] = feature.options.to === "queue" ? ["queueAddList"] : feature.options.to === "playlist" ? ["account", "membership", "addBatch"] : []
  return { ...health, required: [...new Set([...health.required, ...required])], optional: feature.options.to === "playlist" ? [...health.optional, "playlists"] : health.optional }
}
const unique = <T>(rows: readonly T[]): T[] => [...new Set(rows)]
// YouTube gets these requests once. A refusal or an unreadable answer ends the job, so a second route that could still send it helps nobody.
const oneAnswer = new Set<JobId>(["playlists", "add", "remove", "addBatch", "removeBatch"])
const routeFailures = new Set<string>(["missing", "threw", "timeout", "rejected", "unrecognised"])
/** A route's own active signal says how it last failed in this tab; a route with none keeps the authority's fact. */
function withEvidence(routes: JobRoutes | undefined, records: readonly MonitorRecord[]): JobRoutes | undefined {
  if (!routes) return
  const [first, ...rest] = routes.routes.map(route => {
    const latest = records.filter(row => row.signal.route === route.route && routeFailures.has(row.signal.kind)).sort((a, b) => b.signal.lastSeen - a.signal.lastSeen)[0]
    return latest ? { route: route.route, state: latest.signal.kind as RouteFact["state"] } : route
  })
  return first ? { routes: [first, ...rest] } : routes
}
export function deriveStatus(input: {
  readonly enabled: readonly EnabledMonitorFeature[]
  readonly facts: HealthFacts
  readonly journal: MonitorJournal
  readonly tabId: number
}): { readonly kind: "statuses"; readonly statuses: readonly MonitorStatus[] } | { readonly kind: "unavailable" } {
  const { facts, enabled, tabId } = input
  const records = input.journal.signals.filter(row => row.tabId === tabId && row.signal.site === facts.site && row.active && !diagnosticOnly(row.signal))
  const statuses: MonitorStatus[] = []
  for (const feature of enabled) {
    if (!feature.options.on) continue
    if (feature.id === "sync") {
      const current = facts.background.get("sync")
      if (!current || (current.state !== "working" && !current.kinds.length)) return { kind: "unavailable" }
      statuses.push({ feature: "sync", state: current.state, jobs: [], anchors: [], actions: [], kinds: [...current.kinds], destinations: [] })
      continue
    }
    const health = dependencies(feature, facts)
    if (!health) return { kind: "unavailable" }
    if (feature.id === "gather" && facts.core === "present" && facts.gather.player === "unavailable") return { kind: "unavailable" }
    const actionsEnabled = (Object.keys(health.actions ?? {}) as MusicControl[]).filter(action => actionEnabled(feature, action))
    const music = feature.id === "music-actions" || feature.id === "music-keys"
    const keys = feature.id === "music-keys"
    const has = (...controls: MusicControl[]) => controls.some(control => actionsEnabled.includes(control))
    const optional: JobId[] = []
    const anchorIds = music ? [] : unique([...health.anchors, ...(health.optionalAnchors ?? [])])
    if (music) {
      if (actionsEnabled.some(action => action !== "bar")) {
        optional.push("itemInfo")
        anchorIds.push("music-items")
      }
      if (has("bar")) anchorIds.push("music-player-bar")
      if (has("save", "picker", "bar")) optional.push("membership", "unsave", "create", "accountLabel")
      if ((keys && actionsEnabled.some(action => action !== "remove")) || has("bar", "next", "queue")) optional.push("nowPlaying")
      if (has("queue", "next")) {
        optional.push("queueRemoveIds")
        if (!keys) anchorIds.push("music-headers")
      }
      if (has("remove")) optional.push("queueReinsert")
      if (has("queue", "next", "remove", "mix")) optional.push("castState")
    } else optional.push(...health.optional)
    const jobsNeeded = unique([...health.required, ...optional, ...actionsEnabled.flatMap(action => health.actions?.[action] ?? [])])
    if (facts.core === "present" && (jobsNeeded.some(job => !facts.jobs.has(job)) || anchorIds.some(anchor => !facts.anchors.has(anchor)))) return { kind: "unavailable" }
    const relevant = (row: MonitorRecord) => row.signal.feature === null || row.signal.feature === feature.id
    const failed = (job: JobId): boolean => {
      if (job === "account" && facts.accountKeys === "missing") return true
      if (input.journal.passed.some(row => row.tabId === tabId && row.site === facts.site && row.job === job)) return false
      const failure = records.filter(row => row.signal.job === job && relevant(row))
      const routes = withEvidence(
        facts.jobs.get(job),
        records.filter(row => row.signal.job === job)
      )
      if (failure.some(row => row.signal.kind === "no-effect")) return true
      if (oneAnswer.has(job) && failure.some(row => row.signal.kind === "unrecognised" || row.signal.kind === "rejected")) return true
      if (!routes || routes.routes.some(route => route.state === "usable")) return false
      return routes.routes.every(route => route.state !== "timeout" || failure.some(row => row.signal.kind === "timeout"))
    }
    const jobs = jobsNeeded.filter(failed)
    // A tab's anchor check arrives as a recorded signal, so it outlives the worker that heard it.
    const missingAnchors = anchorIds.filter(anchor => {
      const observation = facts.anchors.get(anchor)
      return (observation !== undefined && anchorMissing(observation)) || records.some(row => row.signal.kind === "anchor-missing" && row.evidence.kind === "anchor" && row.evidence.anchor === anchor)
    })
    const membership = records.filter(row => row.signal.job === "membership" && relevant(row)).sort((a, b) => b.signal.lastSeen - a.signal.lastSeen)[0]?.evidence
    // A picker key without any shortcut key has nothing left once no check mark can be read.
    const pickerAlone = feature.id === "shortcuts" && facts.site === "www" && feature.options.picker !== null && !feature.options.list.some(entry => entry.key)
    const pickerBlocked = (music || pickerAlone) && jobs.includes("membership") && (membership?.kind !== "checks" || membership.pickerBlocked)
    const pointed = !jobs.includes("itemInfo") && !missingAnchors.includes("music-items")
    const playing = !jobs.includes("nowPlaying")
    const actions = actionsEnabled.filter(action => {
      if (!music) return health.actions?.[action]?.some(failed)
      if (action === "next" || action === "queue") {
        const insert = !jobs.includes("queueInsert") && (pointed || (keys && playing && !jobs.includes("itemInfo")))
        const move = !jobs.includes("queueMove") && pointed
        return !insert && !move
      }
      if (health.actions?.[action]?.some(failed)) return true
      if (action === "bar" && missingAnchors.includes("music-player-bar")) return true
      if (action === "save" || action === "bar" || action === "picker") {
        if (pickerBlocked && (action === "picker" || !facts.musicSave)) return true
        return action !== "bar" && !(pointed || (keys && playing))
      }
      return !(pointed || (keys && action !== "remove" && playing && !jobs.includes("itemInfo")))
    })
    let whole = facts.core === "missing" || health.required.some(failed) || health.anchors.some(anchor => missingAnchors.includes(anchor))
    let partial = jobs.length > 0 || missingAnchors.length > 0 || actions.length > 0
    if ((actions.length && actions.length === actionsEnabled.length) || (pickerAlone && pickerBlocked)) whole = true
    const kinds: BreakageKind[] = []
    if (facts.core === "missing" || (facts.accountKeys === "missing" && jobs.includes("account"))) kinds.push("missing")
    if (missingAnchors.length) kinds.push("anchor-missing")
    for (const row of records.filter(relevant)) {
      const kind = row.signal.kind
      if (kind === "quiet-route-noisy" && row.signal.feature === feature.id) {
        partial = true
        kinds.push(kind)
      }
      if (kind === "cannot-measure" && feature.id === "auto-add") {
        partial = true
        kinds.push(kind)
        if (input.journal.counters.some(counter => counter.tabId === tabId && counter.site === facts.site && counter.feature === "auto-add" && counter.cannotMeasure >= MONITOR_CANNOT_MEASURE))
          whole = true
      }
      if (row.signal.job !== null && jobs.includes(row.signal.job) && kind !== "cannot-measure" && kind !== "anchor-missing") kinds.push(kind)
    }
    const destinations: MonitorStatus["destinations"][number][] = []
    if (feature.id === "gather") {
      // Player misses come from distinct destination tabs. Gather has already scoped and ordered them.
      if (facts.gather.player === "no-effect") {
        partial = true
        destinations.push("player")
        kinds.push("no-effect")
      }
      for (const target of ["queue", "playlist"] as const) {
        const destinationJobs: readonly JobId[] = target === "queue" ? ["queueAddList"] : ["account", "membership", "addBatch"]
        if (facts.gather[target] !== "usable" || destinationJobs.some(job => jobs.includes(job))) {
          partial = true
          destinations.push(target)
        }
      }
      whole = facts.core === "missing" || destinations.length === 3
    }
    if ((whole || partial) && !jobs.length && !missingAnchors.length && !actions.length && !kinds.length) kinds.push("no-effect")
    const unavailable = records.filter(row => relevant(row) && row.signal.job && jobs.includes(row.signal.job))
    const missingCommands = unique(unavailable.map(row => missingCommand(row.signal)).filter(id => id !== null))
    const save = facts.site === "music" ? "save" : "add"
    const manualSave = music || feature.id === "quick-save" || feature.id === "shortcuts"
    const retrySave =
      manualSave &&
      facts.core === "present" &&
      !jobs.includes("account") &&
      (!pickerBlocked || facts.musicSave) &&
      unavailable.some(row => row.signal.job === save) &&
      !unavailable.some(row => row.signal.job === save && row.signal.kind === "missing")
    statuses.push({
      feature: feature.id,
      ...(missingCommands.length ? { missingCommands } : {}),
      ...(pickerBlocked ? { pickerBlocked: true } : {}),
      ...(retrySave ? { retrySave: true } : {}),
      state: whole ? "not-working" : partial ? "partly-working" : "working",
      jobs: unique(jobs),
      anchors: missingAnchors,
      actions,
      kinds: unique(kinds),
      destinations
    })
  }
  return { kind: "statuses", statuses }
}
export function pageStatuses(statuses: readonly MonitorStatus[], enabled: readonly TabFeature[]): readonly FeatureStatus[] {
  return enabled.flatMap(feature => {
    const status = statuses.find(row => row.feature === feature.id)
    if (!status) return []
    const { state, jobs, anchors, actions, kinds, missingCommands, retrySave, pickerBlocked } = status
    const declared = features.find(row => row.id === feature.id)?.health
    // Gather's extra destination jobs remain background detail. The page contract owns its smaller job vocabulary.
    const allowed = Object.values(declared ?? {}).flatMap(health => [...health.required, ...health.optional, ...Object.values(health.actions ?? {}).flat()])
    return [
      {
        feature: feature.id,
        state,
        jobs: jobs.filter(job => allowed.includes(job)),
        anchors,
        actions,
        kinds,
        ...(missingCommands ? { missingCommands } : {}),
        ...(retrySave ? { retrySave } : {}),
        ...(pickerBlocked ? { pickerBlocked } : {})
      }
    ]
  })
}
export function enabledBackground(input: { readonly settings: Settings; readonly site: HealthFacts["site"]; readonly syncOn: boolean }): readonly EnabledMonitorFeature[] {
  const { settings, site, syncOn } = input
  const result: EnabledMonitorFeature[] = []
  if (site === "www" && settings.browserMenu.on) result.push({ id: "browser-menu", options: { ...settings.browserMenu, on: true } })
  if (settings.anyTabKeys.on && (site !== "music" || settings.musicSection)) result.push({ id: "any-tab-keys", options: { ...settings.anyTabKeys, on: true } })
  if (site === "www" && settings.gather.on) result.push({ id: "gather", options: { ...structuredClone(settings.gather), on: true } })
  if (syncOn) result.push({ id: "sync", options: { on: true } })
  return result
}
