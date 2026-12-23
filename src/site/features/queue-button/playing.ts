import type { QueueAction, QueueResult } from "../../../shared/contracts/queue-routing"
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
  async function menu(selection: Selection, queue: QueueResult | null, run: (action: QueueAction) => void, cancel: () => void) {
    const popovers = await services.popovers()
    if (!popovers || !selection.valid()) {
      cancel()
      if (!scope.disposed) notice(i18n.message("playingQueue_changed"))
      return
    }
    popovers.openWatchMenu({ video: selection.video, anchor: selection.anchor, queue, run, cancel, local: selection.local })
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
      await menu(selection, result, run, cancel)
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
      void menu(selection, null, () => start(selection), () => {})
    }
  }
}
