import type { Site } from "../contracts"
import type { DueNotice, PageFeatureId } from "../contracts/tab-view"
import type { PlaylistId } from "../model"
import type { Failure, ToastPlan } from "../rules/outcomes"
import type { I18n, SimpleMessageKey } from "../i18n"
import { feedbackKey } from "./messages"

export type Titles = {
  video?: string
  playlists?: Readonly<Partial<Record<PlaylistId, string>>>
  channel?: string
  shortcut?: string
  account?: string
}

let characters: Intl.Segmenter | undefined
const limit = 40

export function cut(title: string): string {
  if (title.length <= limit) return title
  characters ??= new Intl.Segmenter("und", { granularity: "grapheme" })
  const parts = [...characters.segment(title)]
  return parts.length > limit
    ? `${parts
        .slice(0, limit)
        .map(part => part.segment)
        .join("")}…`
    : title
}

export { list } from "./list"
import { list } from "./list"

/** Failures whose messages name no playlist, because the reason holds for every playlist alike. */
const failedAlone: readonly Failure[] = ["signed-out", "refused", "rate-limited", "paused", "account-changed", "account-refused", "membership-unreadable"]
const savedFailedAlone: readonly Failure[] = ["signed-out", "account-changed", "account-refused", "membership-unreadable"]

export function toastText(plan: ToastPlan, titles: Titles, site: Site, i18n: I18n): string {
  const known = (text: string | undefined) => (text !== undefined && text.trim() !== "" ? text : undefined)
  const video = known(titles.video)
  const playlist = (id: PlaylistId) => {
    const title = known(titles.playlists?.[id])
    return title === undefined ? i18n.message("copy_missingPlaylist") : cut(title)
  }
  const names = (ids: readonly PlaylistId[]) => list(ids.map(playlist), i18n)
  const shortcut = () => known(titles.shortcut) ?? i18n.message("copy_shortcut")
  // The key is chosen at run time, so the catalogue test checks each one takes exactly these values. Only a named message quotes the video.
  const message = i18n.message as unknown as (key: string, values: Readonly<Record<string, string>>) => string
  const text = (slot: string, values: Readonly<Record<string, string>>) => {
    const key = feedbackKey(site, plan.auto, video !== undefined, slot.replaceAll("-", "_"))
    return message(key, video !== undefined && key.includes("_named_") ? { ...values, video: cut(video) } : values)
  }
  const shown = plan.message
  switch (shown.kind) {
    case "pending":
    case "saved":
    case "first-pick":
    case "already-in":
    case "unknown-channel":
      return text(shown.kind, { targets: names(shown.playlists) })
    case "filtered":
      return text(shown.kind, { channel: known(titles.channel) ?? i18n.message("copy_channel"), targets: names(shown.playlists) })
    case "removed":
      return text(shown.kind, { target: playlist(shown.playlist) })
    case "shortcut-set":
      return text(shown.kind, { shortcut: shortcut(), target: playlist(shown.playlist) })
    case "undo-failed":
      return text(shown.kind, {})
    case "no-playlist":
      return text(shown.kind, { shortcut: shortcut(), account: known(titles.account) ?? i18n.message("copy_account") })
    case "saved-filtered":
      return text(`saved-filtered_${i18n.plural(shown.saved)}_${i18n.plural(shown.filtered)}`, {
        saved: i18n.number(shown.saved),
        filtered: i18n.number(shown.filtered)
      })
    case "failed":
      return text(`failed_${shown.failure}_${i18n.plural(shown.playlists.length)}`, failedAlone.includes(shown.failure) ? {} : { targets: names(shown.playlists) })
    case "saved-failed":
      return text(`saved-failed_${shown.failure}_${i18n.plural(shown.playlists.length)}`, {
        success: names(shown.saved),
        ...(savedFailedAlone.includes(shown.failure) ? {} : { targets: names(shown.playlists) })
      })
  }
}

const featureKeys = {
  "auto-add": "notice_feature_auto_add",
  "shortcuts": "notice_feature_shortcuts",
  "quick-save": "notice_feature_quick_save",
  "queue-button": "notice_feature_queue_button",
  "watch-button": "notice_feature_watch_button",
  "card-menu": "notice_feature_card_menu",
  "gather": "notice_feature_gather",
  "music-actions": "notice_feature_music_actions",
  "music-keys": "notice_feature_music_keys"
} satisfies Record<PageFeatureId, SimpleMessageKey>

// YT-BRK-06: a feature alone gets its own two sentences, so no sentence is put together from pieces (UI-RULE-43).
const singleNotices = {
  "auto-add": "breakage_autoAdd",
  "shortcuts": "notice_one_shortcuts",
  "quick-save": "notice_one_quick_save",
  "queue-button": "breakage_queueButton",
  "watch-button": "notice_watch",
  "card-menu": "breakage_cardMenu"
} satisfies Partial<Record<PageFeatureId, SimpleMessageKey>>

export function siteFeedbackText(i18n: I18n) {
  return {
    actions: {
      undo: i18n.message("toast_action_undo"),
      "try-again": i18n.message("toast_action_try_again"),
      settings: i18n.message("toast_action_settings"),
      choose: i18n.message("toast_action_choose"),
      "sign-in": i18n.message("toast_action_sign_in"),
      reload: i18n.message("toast_action_reload")
    },
    nothingToUndo: i18n.message("toast_nothingToUndo"),
    details: i18n.message("toast_details"),
    dismiss: i18n.message("toast_dismiss")
  }
}

export function noticeText(input: { readonly due: DueNotice; readonly site: Site; readonly unavailableActionNames: readonly string[] }, i18n: I18n): string {
  const [only, ...others] = input.due.features
  const single = input.site === "www" && only !== undefined && !others.length && Object.hasOwn(singleNotices, only) ? singleNotices[only as keyof typeof singleNotices] : undefined
  if (single) return i18n.message(single)
  const names = input.site === "music" && input.unavailableActionNames.length ? input.unavailableActionNames : input.due.features.map(id => i18n.message(featureKeys[id]))
  const features = list(names, i18n)
  if (input.site === "music") return names.length === 1 ? i18n.message("notice_music_one", { features }) : i18n.message("notice_music_other", { features })
  return names.length === 1 ? i18n.message("notice_www_one", { features }) : i18n.message("notice_www_other", { features })
}

export type QueueButtonLabel = "idle" | "busy" | "added" | "unconfirmed" | "failed"
export type QueueButtonToast = "added" | "unconfirmed" | "failed"

const queueLabelKeys = {
  idle: "queueButton_idle",
  busy: "queueButton_busy",
  added: "queueButton_added",
  unconfirmed: "queueButton_unconfirmed",
  failed: "queueButton_failed"
} satisfies Record<QueueButtonLabel, SimpleMessageKey>

export function queueButtonText(i18n: I18n) {
  return {
    label: (state: QueueButtonLabel) => i18n.message(queueLabelKeys[state]),
    toast(kind: QueueButtonToast, title: string | undefined): string {
      const known = title !== undefined && title.trim() !== "" ? cut(title.trim()) : undefined
      switch (kind) {
        case "added":
          return known === undefined ? i18n.message("queueButton_toast_added_untitled") : i18n.message("queueButton_toast_added_named", { title: known })
        case "unconfirmed":
          return known === undefined ? i18n.message("queueButton_toast_unconfirmed_untitled") : i18n.message("queueButton_toast_unconfirmed_named", { title: known })
        case "failed":
          return known === undefined ? i18n.message("queueButton_toast_failed_untitled") : i18n.message("queueButton_toast_failed_named", { title: known })
      }
    }
  }
}
export type QueueButtonText = ReturnType<typeof queueButtonText>
export { musicHintText, wwwHintText, type MusicHint, type WwwHint } from "./hints"

export function autoAddText(i18n: I18n) {
  return {
    cantMeasure(title: string | undefined): string {
      const known = title !== undefined && title.trim() !== "" ? cut(title.trim()) : undefined
      return known === undefined ? i18n.message("autoAdd_cantMeasure_untitled") : i18n.message("autoAdd_cantMeasure_named", { title: known })
    }
  }
}
export type AutoAddText = ReturnType<typeof autoAddText>
