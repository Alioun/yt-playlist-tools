import { isQueueCopy, sameCopy, type QueueCopy, type QueueChange } from "../../shared/contracts/queue-copy"
import { objectShape } from "../../shared/contracts/object-shape"
import type { JsonObject } from "../../shared/contracts/json"
import { isAccountKey, type AccountKey } from "../../shared/model/validation"
import { isQueueSource, type QueueSource } from "./lifecycle"

type Scope = { acct: AccountKey | "signed-out"; container: string }
export type QueueContext = Scope & { private: boolean }
export type SavedQueue = Scope & {
  ref: string
  revision: number
  viewed: number | null
  edited: number | null
  saved: number
  status: "current" | "stale" | "manual" | "opening" | "building"
  copy: QueueCopy | null
}
type Book = { salt: string; grant: string; signedOut: boolean; queues: SavedQueue[]; removed?: string[] }
export type QueueArea = {
  get(key: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string[]): Promise<void>
}
export type QueueStorage = {
  local: QueueArea
  session: QueueArea
  now(): number
  /** Current consent, supported schema and YouTube access. */
  allowed(): boolean
  /** Only a verified YouTube identity in this profile. Unknown identity or container returns undefined. */
  context(container: string): QueueContext | undefined
}
const key = "queueRestore.v1"
const suppressed = "queueRestore.forgotten"
const sourceKey = "queueRestore.tabs"
type Binding = { ref: string; source: QueueSource }
type CloseReason = "forget" | "finished" | "cleared" | "tab-closed" | "uncertain"
const week = 7 * 86_400_000
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const account = (v: unknown) => v === "signed-out" || isAccountKey(v)
const reference = (v: unknown): v is string => uuid(v) || (typeof v === "string" && /^[a-zA-Z0-9+/]{36}$/.test(v))
const container = (v: unknown) => typeof v === "string" && /^(default|firefox-default|firefox-container-[0-9]+)$/.test(v)
const time = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0
const activity = (v: unknown) => v === null || time(v)
function isSaved(v: unknown): v is SavedQueue {
  return (
    objectShape(v, {
      ref: reference,
      revision: time,
      acct: account,
      container,
      viewed: activity,
      edited: activity,
      saved: time,
      status: s => s === "current" || s === "stale" || s === "manual" || s === "opening" || s === "building",
      copy: c => c === null || isQueueCopy(c)
    }) &&
    (v.viewed !== null || v.edited !== null) &&
    (v.copy !== null || v.status === "stale")
  )
}
function isBook(v: unknown): v is Book & JsonObject {
  return objectShape(
    v,
    { salt: uuid, grant: uuid, signedOut: b => typeof b === "boolean", queues: qs => Array.isArray(qs) && qs.every(isSaved) && new Set(qs.map(q => q.ref)).size === qs.length },
    { removed: ids => Array.isArray(ids) && ids.every(reference) }
  )
}
// Keep local references stable without retaining removed account keys or YouTube list IDs.
export async function localReference(...parts: string[]) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)))
  return btoa(String.fromCharCode(...new Uint8Array(digest, 0, 27)))
}
const sameScope = (a: Scope, b: Scope) => a.acct === b.acct && a.container === b.container
const latest = (q: SavedQueue) => Math.max(q.viewed ?? 0, q.edited ?? 0)

export function createQueueSaves(ports: QueueStorage) {
  const { local, session } = ports
  let lane = Promise.resolve()
  let generation = 0
  const observers = new Map<string, { scope: Scope; token: symbol }>()
  let attempt = new AbortController()
  function cancel() {
    attempt.abort()
    attempt = new AbortController()
  }
  function stop() {
    generation++
    observers.clear()
    cancel()
  }
  function serial<T>(run: () => Promise<T>) {
    const next = lane.then(run)
    lane = next.then(
      () => {},
      () => {}
    )
    return next
  }
  const fresh = (q: SavedQueue) => ports.now() - latest(q) < week
  const write = (book: Book) => local.set({ [key]: book })
  async function bindings(): Promise<Binding[]> {
    const raw = (await session.get(sourceKey))[sourceKey]
    if (raw === undefined) return []
    if (!Array.isArray(raw) || !raw.every((b): b is Binding => objectShape(b, { ref: reference, source: isQueueSource }))) throw Error("Invalid queue tab references")
    return raw
  }
  async function unbind(refs: string[]) {
    if (!refs.length) return
    const all = await bindings()
    const kept = all.filter(b => !refs.includes(b.ref))
    if (kept.length === all.length) return
    await session.set({ [sourceKey]: kept })
    return kept
  }
  async function bind(ref: string, source: QueueSource) {
    const all = await bindings()
    const prior = all.find(b => b.ref === ref)?.source
    if (prior?.tab === source.tab && prior.window === source.window && prior.document === source.document) return
    await session.set({ [sourceKey]: [...all.filter(b => b.ref !== ref), { ref, source }] })
  }
  async function stored() {
    const raw = (await local.get(key))[key]
    if (raw === undefined || raw === null) return
    if (!isBook(raw)) throw Error("Invalid queue save")
    return raw
  }
  async function read(retired: readonly string[] = []): Promise<Book | undefined> {
    const raw = await stored()
    if (!raw) return
    const queues = raw.queues.filter(q => fresh(q) && (raw.signedOut || q.acct !== "signed-out") && !retired.includes(q.ref))
    if (queues.length !== raw.queues.length) {
      await write({ ...raw, queues })
      await unbind(raw.queues.filter(q => !queues.includes(q)).map(q => q.ref))
    }
    return { ...raw, queues }
  }
  function verified(scope: Scope) {
    if (!ports.allowed() || !account(scope.acct) || !container(scope.container)) return false
    const live = ports.context(scope.container)
    return live?.private === false && sameScope(live, scope)
  }
  function admitted(book: Book | undefined, scope: Scope): book is Book {
    return !!book && (scope.acct !== "signed-out" || book.signedOut) && verified(scope)
  }
  async function forgotten() {
    const refs = (await session.get(suppressed))[suppressed]
    if (refs === undefined) return []
    if (!Array.isArray(refs) || !refs.every(reference)) throw Error("Invalid forgotten queue references")
    return refs
  }
  function removeMatching(acct: Scope["acct"], source?: "notification") {
    generation++
    cancel()
    for (const [ref, o] of observers) if (o.scope.acct === acct) observers.delete(ref)
    return serial(async () => {
      const current = await stored()
      if (!current) return
      const book: Book & JsonObject = { ...current }
      const refs = current.queues.filter(q => q.acct === acct).map(q => q.ref)
      if (acct === "signed-out") {
        if (!book.signedOut && !refs.length) return
        book.signedOut = false
      } else {
        const id = await localReference(book.salt, acct)
        const removed = current.removed ?? []
        if (!removed.includes(id)) book.removed = [...removed, id]
        else if (source === "notification" && !refs.length) return
      }
      // Keep the references available for a retry until their tab bindings are gone.
      const tabs = await unbind(refs)
      if (tabs && (await bindings()).some(b => refs.includes(b.ref))) throw Error("Queue tab removal unconfirmed")
      book.queues = book.queues.filter(q => q.acct !== acct)
      book.grant = crypto.randomUUID()
      await write(book)
      return { book, tabs }
    })
  }
  async function retire(book: Book, ref: string, reason: CloseReason) {
    const q = book.queues.find(q => q.ref === ref)
    if (reason === "uncertain") {
      if (q && q.status !== "manual" && q.status !== "stale") {
        q.status = "manual"
        q.revision++
        await write(book)
      }
    } else {
      const refs = await forgotten()
      if (!refs.includes(ref)) await session.set({ [suppressed]: [...refs, ref] })
      if (q) {
        book.queues.splice(book.queues.indexOf(q), 1)
        await write(book)
      }
    }
    await unbind([ref])
  }
  function close(ref: string, scope: Scope, reason: CloseReason) {
    generation++
    cancel()
    observers.delete(ref)
    return serial(async () => {
      const book = await read()
      if (!admitted(book, scope)) return
      if (book.queues.some(q => q.ref === ref && !sameScope(scope, q))) return
      await retire(book, ref, reason)
    })
  }
  function reconcile(lookup: () => Promise<(source: QueueSource) => "tab-closed" | "uncertain" | undefined>) {
    const started = generation
    return serial(async () => {
      if (!ports.allowed()) return
      const book = await read()
      if (!book || !ports.allowed()) return
      const sources = await bindings()
      if (!sources.length) return
      const classify = await lookup()
      for (const { ref, source } of sources) {
        if (generation !== started || !ports.allowed()) return
        const reason = classify(source)
        const row = book.queues.find(q => q.ref === ref)
        if (!reason || !row || (ports.context(row.container) && !verified(row))) continue
        cancel()
        observers.delete(ref)
        await retire(book, ref, reason)
      }
    })
  }
  function track(context: QueueContext, ref: string, resume = false, grant?: string, source?: QueueSource) {
    const started = generation
    const scope = { acct: context.acct, container: context.container }
    return serial(async () => {
      if (context.private !== false || !reference(ref) || !verified(scope) || (source && !isQueueSource(source))) return
      const refs = await forgotten()
      const book = await read(refs)
      if (started !== generation || !admitted(book, scope) || (grant !== undefined && grant !== book.grant) || book.queues.some(q => q.ref === ref && !sameScope(q, scope))) return
      if (refs.includes(ref)) {
        if (!resume) return
        await session.set({ [suppressed]: refs.filter(r => r !== ref) })
        if (started !== generation || !verified(scope)) return
      }
      // A reopened player can report zero before the user presses Play. Passive reads
      // belong only to the document that last watched or edited this queue.
      let touched = !!source && (await bindings()).some(b => b.ref === ref && b.source.tab === source.tab && b.source.document === source.document)
      if (started !== generation || !verified(scope)) return
      let pending: { batch: { change: QueueChange; now: number }; result: Promise<string> } | undefined
      const token = Symbol()
      observers.set(ref, { scope, token })
      const active = () => observers.get(ref)?.token === token && verified(scope)
      return {
        close(reason: CloseReason) {
          return active() ? close(ref, scope, reason) : Promise.resolve()
        },
        capture(change: QueueChange) {
          if (
            !active() ||
            !objectShape(change, { kind: v => v === "view" || v === "edit" || v === "position", copy: v => v === null || isQueueCopy(v) }) ||
            (change.kind === "view" && change.copy?.current === null)
          )
            return Promise.resolve("blocked")
          if (change.kind === "position" && !touched) return Promise.resolve("ignored")
          touched = true
          if (pending && pending.batch.change.kind === change.kind && pending.batch.change.copy && change.copy) {
            pending.batch.change = structuredClone(change)
            pending.batch.now = ports.now()
            return pending.result
          }
          cancel()
          const batch = { change: structuredClone(change), now: ports.now() }
          const result = serial(async () => {
            if (pending?.result === result) pending = undefined
            const {
              change: { kind, copy },
              now
            } = batch
            const book = await read()
            if (!active() || !admitted(book, scope) || (grant !== undefined && grant !== book.grant)) return "blocked"
            const prior = book.queues.find(q => q.ref === ref)
            if (!prior && kind === "position") return "ignored"
            if (prior && prior.saved === now && sameCopy(prior.copy, copy) && ((kind === "view" && prior.viewed === now) || (kind === "edit" && prior.edited === now))) return "ignored"
            if (prior && kind === "position" && (prior.status !== "current" || sameCopy(copy, prior.copy))) return "ignored"
            const row: SavedQueue = {
              ...scope,
              ref,
              revision: (prior?.revision ?? 0) + 1,
              viewed: kind === "view" ? now : (prior?.viewed ?? null),
              edited: kind === "edit" ? now : (prior?.edited ?? null),
              saved: copy ? now : (prior?.saved ?? now),
              copy: copy ?? prior?.copy ?? null,
              status: copy ? "current" : "stale"
            }
            const queues = book.queues.filter(q => q.ref !== ref)
            queues.push(row)
            try {
              await write({ ...book, queues })
            } catch {
              row.copy = prior?.copy ?? null
              row.saved = prior?.saved ?? now
              row.status = "stale"
              if (!active()) return "blocked"
              await write({ ...book, queues })
            }
            if (source && active()) await bind(ref, source)
            return row.status === "current" ? "saved" : "stale"
          })
          pending = { batch, result }
          return result
        }
      }
    })
  }
  return {
    preferences: (withoutSetup?: AccountKey) =>
      serial(async () => {
        const book = await read()
        if (withoutSetup && book?.removed?.includes(await localReference(book.salt, withoutSetup))) return null
        return book ? { salt: book.salt, grant: book.grant, signedOut: book.signedOut } : null
      }),
    enable: () =>
      serial(async () => {
        const book = await read()
        if (!ports.allowed()) return false
        if (!book) await write({ salt: crypto.randomUUID(), grant: crypto.randomUUID(), signedOut: false, queues: [] })
        return true
      }),
    signedOut(on: boolean) {
      if (!on) return removeMatching("signed-out")
      return serial(async () => {
        const book = await read()
        if (book && ports.allowed() && !book.signedOut) await write({ ...book, grant: crypto.randomUUID(), signedOut: true })
      })
    },
    disable() {
      stop()
      return serial(async () => {
        await local.remove([key]).catch(() => local.set({ [key]: null }))
        await session.remove([suppressed, sourceKey])
      })
    },
    removeAccount: (acct: AccountKey, source?: "notification") => removeMatching(acct, source),
    track,
    reconcile,
    forget(context: QueueContext, ref: string) {
      if (context.private !== false || !verified(context) || !reference(ref)) return Promise.resolve()
      return close(ref, context, "forget")
    },
    list: (context: QueueContext) =>
      serial(async () => {
        if (context.private !== false || !verified(context)) return []
        const book = await read(await forgotten())
        return admitted(book, context) ? book.queues.filter(q => sameScope(q, context)) : []
      }),
    stop,
    drain: () => lane,
    signal: () => attempt.signal,
    verified,
    fresh,
    select: (ref?: string) =>
      serial(async () => {
        const book = await read(await forgotten())
        if (!book || !ports.allowed()) return
        if (ref !== undefined) return book.queues.find(q => q.ref === ref)
        const watched = book.queues.filter(q => q.viewed !== null).sort((a, b) => b.viewed! - a.viewed!)
        if (watched[0]?.viewed !== watched[1]?.viewed) return watched[0]
        return undefined
      }),
    mark: (expected: SavedQueue, status: SavedQueue["status"], signal: AbortSignal) =>
      serial(async () => {
        const book = await read()
        const row = book?.queues.find(q => q.ref === expected.ref)
        if (!book || !row || signal.aborted || row.revision !== expected.revision || !sameScope(row, expected) || !ports.allowed()) return
        row.status = status
        row.revision++
        await write(book)
        return row
      })
  }
}
export type QueueSaves = ReturnType<typeof createQueueSaves>
