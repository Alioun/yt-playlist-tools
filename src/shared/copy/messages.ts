import type { Site } from "../contracts"

type Group = `${Site}_${"manual" | "auto"}_${"untitled" | "named"}`

/** The feedback messages the catalogue holds for each site, mode and title form, in catalogue spelling. */
const held: Readonly<Record<Group, string>> = {
  www_manual_untitled:
    "pending saved removed undo_failed first_pick shortcut_set already_in no_playlist filtered unknown_channel saved_filtered_one_one saved_filtered_one_other saved_filtered_other_one saved_filtered_other_other failed_signed_out_one saved_failed_signed_out_one failed_not_sent_one saved_failed_not_sent_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_missing_one saved_failed_missing_one failed_full_one saved_failed_full_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one failed_account_changed_one saved_failed_account_changed_one failed_account_refused_one saved_failed_account_refused_one failed_membership_unreadable_one saved_failed_membership_unreadable_one failed_unrecognised_one saved_failed_unrecognised_one failed_missing_other saved_failed_missing_other failed_full_other saved_failed_full_other",
  www_manual_named:
    "pending saved removed first_pick already_in filtered unknown_channel saved_filtered_one_one saved_filtered_one_other saved_filtered_other_one saved_filtered_other_other saved_failed_signed_out_one failed_not_sent_one saved_failed_not_sent_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_missing_one saved_failed_missing_one failed_full_one saved_failed_full_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one saved_failed_account_changed_one saved_failed_account_refused_one failed_membership_unreadable_one saved_failed_membership_unreadable_one failed_unrecognised_one saved_failed_unrecognised_one failed_missing_other saved_failed_missing_other failed_full_other saved_failed_full_other",
  www_auto_untitled:
    "saved saved_failed_signed_out_one failed_not_sent_one saved_failed_not_sent_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_missing_one saved_failed_missing_one failed_full_one saved_failed_full_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one saved_failed_account_changed_one saved_failed_account_refused_one saved_failed_membership_unreadable_one failed_unrecognised_one saved_failed_unrecognised_one failed_missing_other saved_failed_missing_other failed_full_other saved_failed_full_other",
  www_auto_named:
    "saved saved_failed_signed_out_one failed_not_sent_one saved_failed_not_sent_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_missing_one saved_failed_missing_one failed_full_one saved_failed_full_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one saved_failed_account_changed_one saved_failed_account_refused_one saved_failed_membership_unreadable_one failed_unrecognised_one saved_failed_unrecognised_one failed_missing_other saved_failed_missing_other failed_full_other saved_failed_full_other",
  music_manual_untitled:
    "pending saved removed first_pick already_in filtered unknown_channel saved_filtered_one_one saved_filtered_one_other saved_filtered_other_one saved_filtered_other_other failed_signed_out_one saved_failed_signed_out_one failed_not_sent_one saved_failed_not_sent_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_missing_one saved_failed_missing_one failed_full_one saved_failed_full_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one saved_failed_account_changed_one saved_failed_account_refused_one failed_membership_unreadable_one saved_failed_membership_unreadable_one failed_unrecognised_one saved_failed_unrecognised_one failed_missing_other saved_failed_missing_other failed_full_other saved_failed_full_other",
  music_manual_named:
    "saved_failed_signed_out_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one failed_unrecognised_one saved_failed_unrecognised_one",
  music_auto_untitled:
    "saved saved_failed_signed_out_one failed_not_sent_one saved_failed_not_sent_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_missing_one saved_failed_missing_one failed_full_one saved_failed_full_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one saved_failed_account_changed_one saved_failed_account_refused_one saved_failed_membership_unreadable_one failed_unrecognised_one saved_failed_unrecognised_one failed_missing_other saved_failed_missing_other failed_full_other saved_failed_full_other",
  music_auto_named:
    "saved_failed_signed_out_one failed_unconfirmed_one saved_failed_unconfirmed_one failed_refused_one saved_failed_refused_one failed_rate_limited_one saved_failed_rate_limited_one failed_unrecognised_one saved_failed_unrecognised_one"
}
/** Every feedback key, which the catalogue check matches against the catalogue. Built on first use, so a bundle that never shows a toast drops the list. */
export function feedbackKeys(): readonly string[] {
  return Object.entries(held).flatMap(([group, slots]) => slots.split(" ").map(slot => `feedback_${group}_${slot}`))
}
let keys: ReadonlySet<string> | undefined

/**
 * The catalogue holds a message only where its English differs, so a form it lacks reuses a more general one. The most
 * specific held key wins, trying the `one` form for `other`, the rate-limited text for a pause, manual for auto, YouTube's
 * for YouTube Music and untitled for named, in that order of preference.
 */
export function feedbackKey(site: Site, auto: boolean, named: boolean, slot: string): string {
  keys ??= new Set(feedbackKeys())
  for (const title of named ? ["named", "untitled"] : ["untitled"])
    for (const host of site === "music" ? ["music", "www"] : ["www"])
      for (const mode of auto ? ["auto", "manual"] : ["manual"])
        for (const reason of slot.includes("_paused_") ? [slot, slot.replace("_paused_", "_rate_limited_")] : [slot])
          for (const form of reason.endsWith("_other") ? [reason, reason.replace(/_other$/, "_one")] : [reason]) {
            const key = `feedback_${host}_${mode}_${title}_${form}`
            if (keys.has(key)) return key
          }
  throw new Error(`Missing feedback message ${slot}`)
}
