import type { QueueAction } from "../../../shared/contracts/queue-routing"
import type { I18n } from "../../../shared/i18n"
import type { VideoId } from "../../../shared/model"
import type { QueueClient } from "../../core/playing-queue"
import type { Scope } from "../../core/scope"
import type { Feedback } from "../../kit/feedback"
import type { Popovers } from "../../popovers/types"

export type PlayingServices = {
  client: QueueClient
  i18n: I18n
  popovers(): Promise<Popovers | null>
}
export type Selection = { video: VideoId; anchor: Element; valid(): boolean; local(): void }

export function playingActions(scope: Scope, services: PlayingServices, feedback: () => Feedback | null, showFeedback: () => boolean, render: () => void) {
  const { client, i18n } = services
  const active = new Map<VideoId, string>()
  function notice(text: string) {
    feedback()?.toaster.show({ text, tone: "failure", auto: false, action: null })
  }
  async function menu(selection: Selection, status: string, choices: { label: string; select(): void }[], cancel: () => void) {
    const popovers = await services.popovers()
    if (!popovers || !selection.valid()) {
      cancel()
      if (!scope.disposed) notice(i18n.message("playingQueue_changed"))
      return
    }
    popovers.openWatchMenu({ video: selection.video, anchor: selection.anchor, status, share: null, autoAdd: null, quickSave: null,
      pickerKey: null, queueRows: { choices, cancel } })
  }
  function start(selection: Selection) {
    const { video: videoId } = selection
    if (active.has(videoId) || !selection.valid()) return
    const token = crypto.randomUUID()
    active.set(videoId, token)
    render()
    const unlock = () => {
      if (active.get(videoId) !== token) return
      active.delete(videoId)
      render()
    }
    const release = scope.add(client.source(token, selection.valid))
    let ended = false
    const finish = () => {
      if (ended) return
      ended = true
      unlock()
      release()
      stop()
    }
    const stop = scope.timeout(finish, 60_000)
    const cancel = () => {
      finish()
      void client.request({ token, videoId, action: "cancel" })
    }
    async function run(action: QueueAction) {
      if (ended || scope.disposed) return
      if (!selection.valid()) { cancel(); notice(i18n.message("playingQueue_changed")); return }
      const result = await client.request({ token, videoId, action })
      if (ended || scope.disposed) return
      if (result.kind === "added") {
        unlock()
        const session = feedback()
        if (!session || !result.undo || !showFeedback()) finish()
        if (session && showFeedback()) session.toaster.show({
          text: i18n.message("queueButton_added"), tone: "confirmation", auto: false,
          action: result.undo ? { ...session.action("undo", async () => {
            const response = await client.request({ token, videoId, action: "undo" })
            finish()
            return response.kind === "removed" ? null : { text: i18n.message("playingQueue_undoFailed"), tone: "failure", auto: false, action: null }
          }), release: finish } : null
        })
        return
      }
      if (result.kind === "changed" || result.kind === "refused") {
        finish()
        notice(i18n.message(result.kind === "changed" ? "playingQueue_changed" : "playingQueue_refused"))
        return
      }
      const choice = (label: string, next: QueueAction) => ({ label, select: () => void run(next) })
      const local = { label: i18n.message("playingQueue_local"), select() { cancel(); selection.local() } }
      if (result.kind === "choose") {
        const choices = result.choices.map((item, index) => choice(i18n.message("playingQueue_choice", {
          title: item.title, state: i18n.message(item.playing ? "playingQueue_playing" : "playingQueue_paused"),
          window: i18n.number(item.windowId), tab: i18n.number(item.tab)
        }), index))
        await menu(selection, i18n.message(result.silent ? "playingQueue_missing" : "playingQueue_choose"), choices, cancel)
      } else if (result.kind === "confirm") {
        const keys = { now: "playingQueue_now", duplicate: "playingQueue_duplicate", partial: "playingQueue_partial" } as const
        await menu(selection, i18n.message(keys[result.risk]), [choice(i18n.message(result.risk === "partial" ? "playingQueue_anyway" : "playingQueue_again"), "again")], cancel)
      } else if (result.kind === "uncertain") {
        await menu(selection, i18n.message(result.present ? "playingQueue_present" : "playingQueue_uncertain"), [choice(i18n.message("playingQueue_check"), "check"), choice(i18n.message("playingQueue_anyway"), "again")], cancel)
      } else {
        await menu(selection, i18n.message(result.kind === "silent" ? "playingQueue_silent" : "playingQueue_none"), [choice(i18n.message("playingQueue_check"), "scan"), local], cancel)
      }
    }
    void run("start")
  }
  return {
    start,
    watch(document: Document, working: () => boolean, add: (video: VideoId) => Promise<void>) {
      client.watch = (video, here, anchor) => {
        const valid = () => !scope.disposed && working() && document.location.pathname === "/watch" &&
          new URLSearchParams(document.location.search).get("v") === video
        const local = () => { if (valid()) void add(video) }
        if (here) local()
        else start({ video, anchor, valid, local })
      }
      scope.add(() => { delete client.watch })
    },
    busy: (video: VideoId) => active.has(video),
    open(selection: Selection) {
      void menu(selection, i18n.message("playingQueue_choose"), [
        { label: i18n.message("playingQueue_add"), select: () => start(selection) },
        { label: i18n.message("playingQueue_local"), select: selection.local }
      ], () => {})
    }
  }
}
