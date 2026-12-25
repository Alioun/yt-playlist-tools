import type { ChangeResult, MembershipRow, PlaylistRow, Privacy, SetVideoId, Site } from "../contracts"
import type { Key, PlaylistId } from "../model"
import type { ChoiceAction, ChoiceRecovery, ChecksAnswer, CreateFailure, ItemPort, Listing, Mark, PickerSource, Undo } from "./source"

export type Mode = "save" | "choose" | "many"
/** `marks: false` reads no membership, so rows show no check marks and no line about them. Both sites' pickers leave it on. */
export type PickerOptions = { readonly marks?: boolean } & (
  | { readonly source: PickerSource<ItemPort>; readonly site: Site; readonly mode: "save" }
  | { readonly source: PickerSource; readonly site: Site; readonly mode: "choose" }
  | { readonly source: PickerSource<null>; readonly site: Site; readonly mode: "many" }
)

export type Refusal = Extract<ChangeResult, { refused: string }>["refused"]
export type TitleProblem = "required" | "too-long" | "angle-brackets"
export type Saved = "present" | "added" | "already-in" | "created"
export type RowStatus =
  | { readonly kind: "idle" | "present" | "unchecked" | "added" | "already-in" | "save-failed" | "removed" | "remove-failed" }
  | { readonly kind: "refused"; readonly reason: Refusal }
  /** A first pick whose save is confirmed and whose choice was refused. Ticking the row again retries only the choice. */
  | { readonly kind: "unchosen"; readonly save: Saved; readonly recovery?: ChoiceRecovery; readonly reason: Refusal; readonly undo: "offered" | "failed" | "none" }
export type PickerRow = {
  readonly id: PlaylistId
  /** Null only for a chosen playlist the list no longer has. */
  readonly title: string | null
  readonly privacy: Privacy | null
  readonly count: number | null
  readonly thumb: string | null
  /** "new": created by this picker and not listed yet. "gone": chosen, but missing from the list. */
  readonly listed: "listed" | "new" | "gone"
  /** With an item, the check always means membership. Settings-only pickers show the choice. */
  readonly check: "on" | "off" | "loading" | "unknown"
  readonly busy: boolean
  readonly status: RowStatus
  readonly key: Key | null
  readonly pinned: boolean
  readonly mark: Mark | null
}
export type MembershipStatus =
  | { readonly kind: "none" | "checking" | "unreadable" }
  | { readonly kind: "known"; readonly count: number }
  /**
   * `unchecked` rows have no answer. `count` of the `checked` rows hold the item. "noYouTubeTab" is an expected limit:
   * YouTube Music's own answer carries no check marks, and no YouTube tab is open to ask.
   */
  | { readonly kind: "partial"; readonly count: number; readonly checked: number; readonly unchecked: number; readonly reason: "noYouTubeTab" | "failed" }
/** `at` stamps the account's saved list. `known` is true once that list or the item's own rows have been read, even when they are empty. */
export type ListStatus = { readonly at: number | null; readonly known: boolean; readonly refreshing: boolean; readonly refreshable: boolean }
export type Creation = "available" | "private" | "noTab" | "signedOut" | "noChannel"
export type CreateState = { readonly kind: "idle" | "pending" } | { readonly kind: "failed"; readonly reason: CreateFailure }
export type TitleCheck = { readonly problem: TitleProblem | null; readonly duplicate: boolean }

export type Closed = { readonly kind: "closed" }
export type Ignored = { readonly kind: "ignored"; readonly reason: "absent" | "busy" | "unchanged" }
export type Unavailable = { readonly kind: "unavailable"; readonly reason: Exclude<Creation, "available"> | "mode" }
export type Refused = { readonly kind: "refused"; readonly reason: Refusal }
export type Changed = { readonly kind: "changed" }
/**
 * A choose-mode pick, reported only after the item's save, if any, and the choice have both answered.
 * A choice skipped as "unauthorized" never started, because consent or the account's authority lapsed after the save.
 */
export type Picked = {
  readonly kind: "picked"
  readonly id: PlaylistId
  readonly save: Saved | null
  readonly undo: Undo | null
  readonly choice: ChangeResult | { readonly skipped: "private" | "unauthorized" }
}
type Skip = Closed | Ignored
export type TickOutcome = { readonly kind: "added" | "already-in" | "present" | "failed" } | Picked | Changed | Refused | Unavailable | Skip
export type UntickOutcome = { readonly kind: "removed"; readonly undo: Undo } | { readonly kind: "failed" } | Changed | Refused | Unavailable | Skip
export type PinOutcome = { readonly kind: "pinned" } | Refused | Unavailable | Skip
export type RefreshOutcome = { readonly kind: "refreshed" | "failed" } | Unavailable | Closed
export type SettingOutcome = { readonly kind: "saved" } | Refused | Skip
export type UndoOutcome = { readonly kind: "undone" | "failed" } | Skip
export type CreateOutcome =
  | { readonly kind: "created"; readonly id: PlaylistId; readonly choice: ChangeResult | null }
  | { readonly kind: "invalid"; readonly problem: TitleProblem }
  | { readonly kind: "failed"; readonly reason: CreateFailure }
  | Picked
  | Refused
  | Unavailable
  | Skip

type Entry = {
  readonly id: PlaylistId
  readonly title: string | null
  readonly privacy?: Privacy | undefined
  readonly count?: number | undefined
  readonly thumb?: string | undefined
  readonly listed: PickerRow["listed"]
}
type RowState = {
  readonly busy: boolean
  readonly status: RowStatus
  /** The row's own answer. `seq` orders it against membership reads: a read that started later replaces it. */
  readonly check?: { readonly on: boolean; readonly seq: number } | undefined
}

const WATCH_LATER = "WL"
const FRESH_MS = 5 * 60 * 1000
const TITLE_LIMIT = 150
const titleOrder = new Intl.Collator()
const IDLE: RowStatus = { kind: "idle" }
const ADDED: RowStatus = { kind: "added" }
const CLOSED: Closed = { kind: "closed" }
const ABSENT: Ignored = { kind: "ignored", reason: "absent" }
const BUSY: Ignored = { kind: "ignored", reason: "busy" }
const UNCHANGED: Ignored = { kind: "ignored", reason: "unchanged" }
const PRIVATE: Unavailable = { kind: "unavailable", reason: "private" }
const NO_TAB: Unavailable = { kind: "unavailable", reason: "noTab" }
const FAILED = { kind: "failed" } as const
const SKIPPED = { skipped: "private" } as const
const UNAUTHORIZED = { skipped: "unauthorized" } as const

/** YT-NEW-02 and YM-PICK-10: required, trimmed, at most 150 characters (code points), no < or >. */
export function titleProblem(title: string): TitleProblem | null {
  const trimmed = title.trim()
  if (trimmed === "") return "required"
  if (/[<>]/.test(trimmed)) return "angle-brackets"
  return [...trimmed].length > TITLE_LIMIT ? "too-long" : null
}

export class PickerModel {
  readonly site: Site
  readonly mode: Mode
  query = $state("")
  /** The new-playlist form's input. A failed creation keeps it; a created playlist clears the title. */
  readonly form = $state<{ title: string; privacy: Privacy }>({ title: "", privacy: "PRIVATE" })
  readonly #options: PickerOptions
  readonly #entries = new Map<PlaylistId, SetVideoId>()
  readonly #unchosen = new Map<PlaylistId, { readonly save: Saved; readonly undo: Undo | null }>()
  #seq = 0
  #listingSeq = 0
  #membersSeq = 0
  /** The latest membership read started. Answers to an earlier one are dropped. */
  #reading = 0
  #readDone: Promise<boolean> | null = null
  #lookup: Promise<boolean> | null = null
  #settingsSeq = 0
  #keys = $state.raw<ReadonlyMap<PlaylistId, Key>>(new Map())
  #sortSeq = 0
  #fetched = false
  #picking = false
  #pinning = false
  #closed = $state(false)
  #tab = $state(true)
  #listing = $state.raw<Listing | null>(null)
  #members = $state.raw<readonly MembershipRow[] | null>(null)
  #base = $state.raw<"listing" | "members">("listing")
  /** "checking" waits for the item's own rows. "looking" has them and waits for the check marks they left out. */
  #membership = $state.raw<"none" | "checking" | "looking" | "read" | "unreadable">("none")
  #gap = $state.raw<"noYouTubeTab" | "failed">("failed")
  #refreshing = $state.raw<Promise<RefreshOutcome> | null>(null)
  #rowStates = $state.raw<ReadonlyMap<PlaylistId, RowState>>(new Map())
  #chosen = $state.raw<ReadonlySet<PlaylistId>>(new Set())
  #quickSave = $state.raw<PlaylistId | null>(null)
  #created = $state.raw<readonly PlaylistRow[]>([])
  #sortAZ = $state(false)
  #creating = $state.raw<CreateState>({ kind: "idle" })
  #ordered = $derived.by(() => this.#order())
  readonly totalRows = $derived(this.#ordered.length)

  readonly rows: readonly PickerRow[] = $derived.by(() => {
    const query = this.query.trim().toLowerCase()
    return query ? this.#ordered.filter(row => row.title?.toLowerCase().includes(query)) : this.#ordered
  })
  readonly membership: MembershipStatus = $derived.by(() => {
    if (this.#membership === "looking") return { kind: "checking" }
    if (this.#membership !== "read") return { kind: this.#membership }
    const own = new Map<PlaylistId, boolean>()
    for (const [id, state] of this.#rowStates) if (state.check) own.set(id, state.check.on)
    const answers: (boolean | null)[] = (this.#members ?? []).map(row => {
      const answer = own.get(row.id) ?? row.contains
      own.delete(row.id)
      return answer
    })
    answers.push(...own.values())
    // With no playlists there is nothing to say about where the item already is.
    if (!answers.length) return { kind: "none" }
    const count = answers.filter(answer => answer === true).length
    const unchecked = answers.filter(answer => answer === null).length
    return unchecked === 0 ? { kind: "known", count } : { kind: "partial", count, checked: answers.length - unchecked, unchecked, reason: this.#gap }
  })
  readonly list: ListStatus = $derived({
    at: this.#listing?.at ?? null,
    known: this.#listing !== null || this.#members !== null,
    refreshing: this.#refreshing !== null,
    refreshable: this.#tab
  })
  readonly creation: Creation = $derived.by(() => {
    const { source } = this.#options
    if (source.creation !== "available") return source.creation
    if (!this.#tab) return "noTab"
    return source.private && source.item === null ? "private" : "available"
  })
  readonly titleCheck: TitleCheck = $derived.by(() => {
    const title = this.form.title.trim()
    return { problem: titleProblem(title), duplicate: title !== "" && this.#ordered.some(row => row.title === title) }
  })

  constructor(options: PickerOptions) {
    const { source } = options
    this.site = options.site
    this.mode = options.mode
    this.#options = options
    this.#tab = source.tab
    this.#sortAZ = source.sortAZ
    this.#keys = source.keys
    this.#quickSave = source.quickSave
    this.#chosen = new Set(source.chosen)
    this.form.privacy = source.privacy ?? "PRIVATE"
    void this.#open(source)
    if (this.site !== "music" || !source.item) void this.#readChoices()
    if (source.item && options.marks !== false) {
      if (this.site === "music") void this.refresh()
      else void this.#readMembership(source.item)
    }
  }

  playlistTitle(id: PlaylistId) {
    return this.#ordered.find(row => row.id === id)?.title ?? null
  }
  get needsYouTube() {
    return this.#gap === "noYouTubeTab"
  }
  get shortcutName() {
    return this.#options.source.shortcutName
  }
  get closed(): boolean {
    return this.#closed
  }
  get sortAZ(): boolean {
    return this.#sortAZ
  }
  get creating(): CreateState {
    return this.#creating
  }
  get pins(): "available" | "private" | "none" {
    if (this.mode === "many") return "none"
    return this.#options.source.private ? "private" : "available"
  }

  async tick(id: PlaylistId, action?: ChoiceAction): Promise<TickOutcome> {
    const skip = this.#skip(id)
    if (skip) return skip
    const options = this.#options
    switch (options.mode) {
      case "save":
        return this.#tickItem(options.source.item, id)
      case "choose":
        return this.#pick(options.source.item, id, action)
      case "many":
        return this.#toggle(id, true)
    }
  }

  async untick(id: PlaylistId): Promise<UntickOutcome> {
    const skip = this.#skip(id)
    if (skip) return skip
    const options = this.#options
    if (options.mode === "choose" && options.source.item) return UNCHANGED
    if (options.mode !== "save") return this.#toggle(id, false)
    if (this.#find(id)?.check !== "on") return UNCHANGED
    this.#mark(id, { busy: true, status: IDLE, check: false })
    const answer = await options.source.item.remove(id, this.#entries.get(id) ?? null)
    if (this.#closed || !options.source.authorized()) return CLOSED
    if (answer.kind === "failed") {
      this.#mark(id, { busy: false, status: { kind: "remove-failed" }, check: true })
      return FAILED
    }
    this.#entries.delete(id)
    this.#mark(id, { busy: false, status: { kind: "removed" }, check: false })
    return { kind: "removed", undo: answer.undo }
  }

  async pin(id: PlaylistId): Promise<PinOutcome> {
    const skip = this.#skip(id)
    if (skip) return skip
    if (this.pins !== "available") return this.pins === "private" ? PRIVATE : { kind: "unavailable", reason: "mode" }
    if (this.#quickSave === id) return UNCHANGED
    if (this.#pinning || this.#picking) return BUSY
    this.#settingsSeq++
    this.#pinning = true
    this.#mark(id, { busy: true })
    const answer = await this.#options.source.pin(id)
    this.#pinning = false
    if (this.#closed || !this.#options.source.authorized()) return CLOSED
    if ("refused" in answer) {
      if (!this.#unchosen.has(id)) return this.#refuse(id, answer.refused)
      this.#mark(id, { busy: false })
      return { kind: "refused", reason: answer.refused }
    }
    this.#quickSave = id
    this.#mark(id, { busy: false })
    return { kind: "pinned" }
  }

  refresh(): Promise<RefreshOutcome> {
    if (this.#closed || !this.#options.source.authorized()) return Promise.resolve(CLOSED)
    if (!this.#tab) return Promise.resolve(NO_TAB)
    let refreshing = this.#refreshing
    if (!refreshing) {
      this.#fetched = true
      refreshing = this.#readFresh()
      this.#refreshing = refreshing
    }
    return refreshing
  }

  async create(title: string, privacy: Privacy): Promise<CreateOutcome> {
    if (this.#closed || !this.#options.source.authorized()) return CLOSED
    if (this.#creating.kind === "pending" || this.#picking || this.#pinning) return BUSY
    this.form.title = title
    this.form.privacy = privacy
    const problem = titleProblem(title)
    if (problem) return { kind: "invalid", problem }
    if (this.creation !== "available") return { kind: "unavailable", reason: this.creation }
    const options = this.#options
    const item = options.mode === "many" ? null : options.source.item
    const playlist = { title: title.trim(), privacy }
    this.#creating = { kind: "pending" }
    this.#picking = options.mode === "choose"
    if (this.#picking) this.#settingsSeq++
    try {
      const answer = await (item ? item.create(playlist) : options.source.create(playlist))
      const firstPick = options.mode === "choose" && item !== null
      if ((this.#closed && !firstPick) || !options.source.authorized()) return CLOSED
      if (answer.kind === "failed") {
        this.#creating = answer
        return answer
      }
      this.#creating = { kind: "idle" }
      this.form.title = ""
      this.#created = [...this.#created, { id: answer.id, title: playlist.title, privacy }]
      if (!options.source.private && !this.#closed) void options.source.savePrivacy(privacy)
      switch (options.mode) {
        case "save":
          this.#mark(answer.id, { status: ADDED, check: true })
          return { kind: "created", id: answer.id, choice: null }
        case "choose":
          this.#mark(answer.id, { busy: true, ...(item && { check: true, status: ADDED }) })
          return await this.#choose(answer.id, item ? "created" : null, answer.undo)
        case "many": {
          this.#mark(answer.id, { busy: true })
          const choice = await options.source.choose(answer.id, true)
          if (this.#closed) return CLOSED
          this.#settle(answer.id, true, choice)
          return { kind: "created", id: answer.id, choice }
        }
        default: {
          const exhaustive: never = options
          return exhaustive
        }
      }
    } finally {
      if (options.mode === "choose") this.#picking = false
    }
  }

  async setSortAZ(on: boolean): Promise<SettingOutcome> {
    if (this.#closed) return CLOSED
    if (on === this.#sortAZ) return UNCHANGED
    const before = this.#sortAZ
    const seq = ++this.#sortSeq
    this.#sortAZ = on
    const answer = await this.#options.source.saveSortAZ(on)
    if (this.#closed) return CLOSED
    if ("ok" in answer) return { kind: "saved" }
    if (seq === this.#sortSeq) this.#sortAZ = before
    return { kind: "refused", reason: answer.refused }
  }

  /** Runs the Undo of a first pick whose save is confirmed and whose choice was refused. */
  async undo(id: PlaylistId): Promise<UndoOutcome> {
    const skip = this.#skip(id)
    if (skip) return skip
    const saved = this.#unchosen.get(id)
    const status = this.#find(id)?.status
    if (!saved?.undo || status?.kind !== "unchosen" || status.undo !== "offered") return UNCHANGED
    this.#mark(id, { busy: true })
    const answer = await saved.undo()
    if (this.#closed || !this.#options.source.authorized()) return CLOSED
    if (answer.kind === "failed") {
      const item = this.#options.source.item
      if (item) await this.#recheck(item, id)
      if (this.#closed || !this.#options.source.authorized()) return CLOSED
      if (this.#find(id)?.check === "on") {
        this.#unchosen.set(id, { save: saved.save, undo: null })
        this.#mark(id, { busy: false, status: { ...status, undo: "failed" } })
      } else {
        this.#unchosen.delete(id)
        this.#mark(id, { busy: false, status: { kind: "remove-failed" } })
      }
      return FAILED
    }
    this.#unchosen.delete(id)
    this.#entries.delete(id)
    this.#mark(id, { busy: false, status: { kind: "removed" }, check: false })
    return { kind: "undone" }
  }

  /**
   * Answers that arrive later change nothing, and no method starts another effect. The one exception is a first pick
   * already under way: it still finishes its save and its choice for this source's account while `authorized()` holds.
   */
  close(): void {
    this.#closed = true
  }

  async #open(source: PickerSource) {
    const seq = ++this.#seq
    const listing = await source.cachedList()
    if (this.#closed) return
    if (listing) this.#takeListing(seq, listing)
    if (this.#fetched || !this.#tab) return
    if (listing === null || source.now() - listing.at > FRESH_MS) {
      this.#fetched = true
      this.#refreshing = this.#readFresh(true)
    }
  }

  /** Resolves once the item's rows are in, or once it is certain none will come. Check marks may still follow. */
  #readMembership(item: ItemPort) {
    this.#lookup = null
    return (this.#readDone = this.#startRead(item))
  }

  async #startRead(item: ItemPort): Promise<boolean> {
    const seq = ++this.#seq
    this.#reading = seq
    this.#membership = "checking"
    const states = new Map(this.#rowStates)
    for (const [id, state] of states) {
      if (!state.busy && state.check?.on === false) states.set(id, { busy: false, status: IDLE })
    }
    this.#rowStates = states
    const answer = await item.membership()
    if (this.#closed || seq !== this.#reading || !this.#options.source.authorized()) return false
    if (answer.kind === "unreadable") return this.#lookUp(item, seq, null)
    this.#takeMembers(seq, answer.rows)
    const need = answer.rows.filter(row => row.contains === null).map(row => row.id)
    if (need.length === 0) this.#membership = "read"
    else this.#lookup = this.#lookUp(item, seq, need)
    return true
  }

  /** Asks the source for the check marks its own answer left out, or for the whole list when `need` is null. */
  async #lookUp(item: ItemPort, seq: number, need: readonly PlaylistId[] | null): Promise<boolean> {
    if (need) this.#membership = "looking"
    const answer: ChecksAnswer = item.checks ? await item.checks(need) : { kind: "unreadable" }
    if (this.#closed || seq !== this.#reading || !this.#options.source.authorized()) return false
    this.#gap = answer.kind === "noYouTubeTab" ? "noYouTubeTab" : "failed"
    if (answer.kind === "read") {
      const found = new Map(answer.rows.map(row => [row.id, row.contains]))
      this.#takeMembers(seq, need ? (this.#members ?? []).map(row => ({ ...row, contains: row.contains ?? found.get(row.id) ?? null })) : answer.rows)
    } else if (!need) {
      this.#members = this.#members?.map(row => ({ ...row, contains: null })) ?? null
      this.#membership = "unreadable"
      return false
    }
    this.#membership = "read"
    return true
  }

  #takeMembers(seq: number, rows: readonly MembershipRow[]) {
    this.#membersSeq = seq
    this.#members = rows
    if (seq > this.#listingSeq) this.#base = "members"
    this.#replaceOwnAnswers(seq, rows)
  }

  async #readChoices() {
    const { source } = this.#options
    if (!source.readChoices || this.#picking || this.#pinning) return
    const seq = ++this.#settingsSeq
    const facts = await source.readChoices(this.#unchosen.size > 0)
    if (this.#closed || seq !== this.#settingsSeq || !source.authorized()) return
    this.#keys = facts?.keys ?? new Map()
    this.#quickSave = facts?.quickSave ?? null
    this.#chosen = new Set(facts?.chosen ? [facts.chosen] : [])
    for (const id of this.#unchosen.keys()) {
      const row = this.#find(id)
      if (!row || row.busy || row.status.kind !== "unchosen") continue
      const status = row.status
      const recovery: ChoiceRecovery = !facts
        ? { kind: "unreadable" }
        : facts.chosen === undefined
          ? { kind: "deleted" }
          : facts.chosen === id || (facts.chosen === facts.expected && status.save === "present" && status.recovery?.kind === "finish")
            ? { kind: "finish" }
            : { kind: facts.chosen === facts.expected ? "retry" : "conflict", current: facts.chosen }
      this.#mark(id, { status: { ...status, recovery } })
    }
  }

  async #readFresh(initial = false): Promise<RefreshOutcome> {
    const { source, marks } = this.#options
    const choices = initial ? null : this.#readChoices()
    const membership = !initial && source.item && marks !== false ? this.#readMembership(source.item) : null
    if (this.site === "music" && source.item && marks !== false) {
      const read = await membership
      await choices
      if (this.#closed) return CLOSED
      if (read) {
        this.#refreshing = null
        return { kind: "refreshed" }
      }
    }
    const seq = ++this.#seq
    const answer = await source.freshList()
    await Promise.all([membership, choices])
    if (this.#closed) return CLOSED
    this.#refreshing = null
    switch (answer.kind) {
      case "listed":
        this.#takeListing(seq, answer.listing)
        return { kind: "refreshed" }
      case "noTab":
        this.#tab = false
        return NO_TAB
      case "failed":
        return FAILED
    }
  }

  #takeListing(seq: number, listing: Listing) {
    if (seq < this.#listingSeq) return
    this.#listingSeq = seq
    this.#listing = listing
    if (seq > this.#membersSeq) this.#base = "listing"
  }

  async #recheck(item: ItemPort, id: PlaylistId) {
    this.#mark(id, { check: null })
    await this.#readMembership(item)
    await this.#lookup
  }

  async #tickItem(item: ItemPort, id: PlaylistId): Promise<TickOutcome> {
    const choose = this.mode === "choose"
    const row = this.#find(id)
    this.#mark(id, { busy: true, status: IDLE })
    if (row?.check === "loading") {
      await this.#readDone
      await this.#lookup
    } else if (row?.check === "unknown" || row?.status.kind === "save-failed" || this.#membership === "none") {
      await this.#recheck(item, id)
    }
    if (this.#closed || !this.#options.source.authorized()) return CLOSED
    const check = this.#find(id)?.check
    if (check === "on") {
      if (choose) {
        this.#mark(id, { status: { kind: "already-in" } })
        return this.#choose(id, "already-in", null)
      }
      this.#mark(id, { busy: false, status: { kind: "already-in" } })
      return { kind: "already-in" }
    }
    if (check !== "off") {
      this.#mark(id, { busy: false, status: { kind: "unchecked" } })
      return FAILED
    }
    const answer = await item.add(id)
    if (this.#closed && !choose) return CLOSED
    if (!this.#options.source.authorized() && !choose) return CLOSED
    if (answer.kind === "unconfirmed" || answer.kind === "failed") {
      if (answer.kind === "unconfirmed" && !this.#closed && this.#options.source.authorized()) {
        await this.#recheck(item, id)
        if (this.#closed || !this.#options.source.authorized()) return CLOSED
        const now = this.#find(id)?.check
        if (now === "on") {
          if (choose) {
            this.#unchosen.set(id, { save: "present", undo: null })
            this.#mark(id, { busy: false, status: { kind: "unchosen", save: "present", undo: "none", reason: "invalid", recovery: { kind: "finish" } } })
            return FAILED
          }
          this.#mark(id, { busy: false, status: { kind: "present" } })
          return { kind: "present" }
        }
        if (now !== "off") {
          this.#mark(id, { busy: false, status: { kind: "unchecked" } })
          return FAILED
        }
      }
      this.#mark(id, { busy: false, status: { kind: "save-failed" } })
      return FAILED
    }
    if (answer.kind === "added" && answer.entry) this.#entries.set(id, answer.entry)
    this.#mark(id, { busy: choose, status: { kind: answer.kind }, check: true })
    return choose ? this.#choose(id, answer.kind, answer.kind === "added" ? answer.undo : null) : { kind: answer.kind }
  }

  async #pick(item: ItemPort | null, id: PlaylistId, action?: ChoiceAction): Promise<TickOutcome> {
    if (this.#picking || this.#pinning) return BUSY
    if (item === null && this.#options.source.private) return PRIVATE
    if (item === null && this.#chosen.has(id)) return UNCHANGED
    const saved = this.#unchosen.get(id)
    this.#picking = true
    this.#settingsSeq++
    try {
      if (item && !saved) return await this.#tickItem(item, id)
      const status = this.#find(id)?.status
      const recovery = status?.kind === "unchosen" ? status.recovery : undefined
      if (recovery?.kind === "deleted") return UNCHANGED
      if (action?.kind === "replace" && (recovery?.kind !== "conflict" || recovery.current !== action.current)) return UNCHANGED
      if (!action && (recovery?.kind === "unreadable" || recovery?.kind === "conflict")) action = { kind: "verify" }
      this.#mark(id, { busy: true })
      return await this.#choose(id, saved?.save ?? null, saved?.undo ?? null, action)
    } finally {
      this.#picking = false
    }
  }

  async #choose(id: PlaylistId, save: Picked["save"], undo: Undo | null, action?: ChoiceAction): Promise<Picked | Refused | Closed> {
    const { source } = this.#options
    const choice = source.private ? SKIPPED : !source.authorized() ? UNAUTHORIZED : action ? await source.choose(id, true, action) : await source.choose(id, true)
    if (this.#closed && save === null) return CLOSED
    if (!source.authorized()) {
      this.close()
      return { kind: "picked", id, save, undo: null, choice: UNAUTHORIZED }
    }
    if ("refused" in choice) {
      if (save === null) return this.#refuse(id, choice.refused)
      this.#unchosen.set(id, { save, undo })
      const recovery = choice.recovery
      if (choice.facts !== undefined) {
        this.#quickSave = choice.facts?.quickSave ?? null
        this.#keys = choice.facts?.keys ?? new Map()
      }
      this.#mark(id, { busy: false, status: { kind: "unchosen", save, reason: choice.refused, undo: undo ? "offered" : "none", ...(recovery && { recovery }) } })
      return { kind: "picked", id, save, undo, choice }
    }
    this.#unchosen.delete(id)
    if ("ok" in choice) this.#chosen = new Set([id])
    this.#mark(id, { busy: false, status: save === null ? IDLE : save === "already-in" || save === "present" ? { kind: save } : ADDED })
    return { kind: "picked", id, save, undo, choice }
  }

  async #toggle(id: PlaylistId, on: boolean): Promise<Changed | Refused | Unavailable | Skip> {
    if (this.#options.source.private) return PRIVATE
    if (this.#chosen.has(id) === on) return UNCHANGED
    this.#mark(id, { busy: true, status: IDLE })
    const answer = await this.#options.source.choose(id, on)
    if (this.#closed) return CLOSED
    return this.#settle(id, on, answer)
  }

  #settle(id: PlaylistId, on: boolean, answer: ChangeResult): Changed | Refused {
    if ("refused" in answer) return this.#refuse(id, answer.refused)
    const chosen = new Set(this.#chosen)
    if (on) chosen.add(id)
    else chosen.delete(id)
    this.#chosen = chosen
    this.#mark(id, { busy: false, status: IDLE })
    return { kind: "changed" }
  }

  #refuse(id: PlaylistId, reason: Refusal): Refused {
    this.#mark(id, { busy: false, status: { kind: "refused", reason } })
    return { kind: "refused", reason }
  }

  #skip(id: PlaylistId): Skip | null {
    if (this.#closed || !this.#options.source.authorized()) return CLOSED
    const row = this.#find(id)
    if (!row) return ABSENT
    return row.busy ? BUSY : null
  }

  #find(id: PlaylistId): PickerRow | undefined {
    return this.#ordered.find(row => row.id === id)
  }

  #mark(id: PlaylistId, change: { readonly busy?: boolean; readonly status?: RowStatus; readonly check?: boolean | null }) {
    const states = new Map(this.#rowStates)
    const before = states.get(id)
    const check = change.check === undefined ? before?.check : change.check === null ? undefined : { on: change.check, seq: ++this.#seq }
    states.set(id, {
      busy: change.busy ?? before?.busy ?? false,
      status: change.status ?? before?.status ?? IDLE,
      ...(check && { check })
    })
    this.#rowStates = states
  }

  /** A read that started after a row's own answer knows better than that answer. A busy row keeps its answer. */
  #replaceOwnAnswers(seq: number, rows: readonly MembershipRow[]) {
    const states = new Map(this.#rowStates)
    let replaced = false
    for (const row of rows) {
      const state = states.get(row.id)
      if (!state || state.busy || (state.check && state.check.seq > seq)) continue
      if ((row.contains === true && state.status.kind === "save-failed") || (row.contains !== null && (state.status.kind === "unchecked" || state.status.kind === "present"))) {
        states.delete(row.id)
        replaced = true
        continue
      }
      if (row.contains === false && this.#unchosen.delete(row.id)) {
        this.#entries.delete(row.id)
        states.delete(row.id)
        replaced = true
        continue
      }
      if (row.contains === null || !state.check) continue
      const { kind } = state.status
      if (kind === "added" || kind === "already-in" || kind === "removed") states.delete(row.id)
      else states.set(row.id, { busy: false, status: state.status })
      replaced = true
    }
    if (replaced) this.#rowStates = states
  }

  #order(): readonly PickerRow[] {
    const listing = this.#listing?.rows ?? []
    const listed = new Map(listing.map(row => [row.id, row]))
    const members = this.#base === "members" ? this.#members : null
    const base: Entry[] = members
      ? members.map(row => {
          const known = listed.get(row.id)
          return {
            id: row.id,
            title: row.title,
            privacy: row.privacy ?? known?.privacy,
            count: row.count ?? known?.count,
            thumb: known?.thumb,
            listed: "listed" as const
          }
        })
      : listing.map(row => ({ ...row, listed: "listed" as const }))
    const present = new Set(base.map(entry => entry.id))
    if (members) {
      for (const [id, state] of this.#rowStates) {
        const row = listed.get(id)
        if (row && !present.has(id) && (state.busy || state.status.kind === "unchecked" || state.status.kind === "unchosen")) {
          base.push({ ...row, listed: "listed" })
          present.add(id)
        }
      }
    }
    const entries: Entry[] = [...this.#created.filter(row => !present.has(row.id)).map(row => ({ ...row, listed: "new" as const })), ...base]
    if (this.mode !== "save" && this.#listing) {
      const shown = new Set(entries.map(entry => entry.id))
      for (const id of this.#chosen) if (!shown.has(id)) entries.push({ id, title: null, listed: "gone" })
    }
    if (this.site === "www") {
      const index = entries.findIndex(entry => entry.id === WATCH_LATER)
      if (index > 0) entries.unshift(...entries.splice(index, 1))
    }
    if (this.#sortAZ) {
      entries.sort((a, b) => Number(a.title === null) - Number(b.title === null) || titleOrder.compare(a.title ?? "", b.title ?? ""))
    }
    const marks: ReadonlyMap<PlaylistId, Mark> = this.mode === "save" ? new Map() : this.#options.source.marks
    if (this.mode === "many") entries.sort((a, b) => Number(marks.has(b.id)) - Number(marks.has(a.id)))
    const facts = this.#members ? new Map(this.#members.map(row => [row.id, row.contains])) : null
    return entries.map(entry => this.#view(entry, marks.get(entry.id) ?? null, facts))
  }

  #view(entry: Entry, mark: Mark | null, facts: ReadonlyMap<PlaylistId, MembershipRow["contains"]> | null): PickerRow {
    const state = this.#rowStates.get(entry.id)
    return {
      id: entry.id,
      title: entry.title,
      privacy: entry.privacy ?? null,
      count: entry.count ?? null,
      thumb: entry.thumb ?? null,
      listed: entry.listed,
      check: this.#check(entry.id, state, facts),
      busy: state?.busy ?? false,
      status: state?.status ?? IDLE,
      key: this.#keys.get(entry.id) ?? null,
      pinned: this.mode !== "many" && this.#quickSave === entry.id,
      mark
    }
  }

  #check(id: PlaylistId, state: RowState | undefined, facts: ReadonlyMap<PlaylistId, MembershipRow["contains"]> | null): PickerRow["check"] {
    if (!this.#options.source.item) return this.#chosen.has(id) ? "on" : "off"
    if (state?.check) return state.check.on ? "on" : "off"
    switch (this.#membership) {
      case "none":
        return "off"
      case "checking":
        return "loading"
      case "unreadable":
        return "unknown"
    }
    const fact = facts?.get(id)
    if (fact === undefined) return "unknown"
    if (fact !== null) return fact ? "on" : "off"
    return this.#membership === "looking" ? "loading" : "unknown"
  }
}
