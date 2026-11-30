import type { I18n } from "../../shared/i18n"
import type { ClaimNotice } from "../../shared/model/types"
import type { Snapshot } from "../../shared/model/settings-view"

/**
 * What a claim left out, said the same way in the popup's notice and the upgrade note (REL-MIG-37, ACC-32). A skipped
 * shortcut gets its own reason and never counts as set up. A target the account already chose is reported as kept.
 * Only ownership drops count as left out.
 */
export function claimLeftOut(i18n: I18n, notice: Snapshot<ClaimNotice>): { readonly skipped: boolean; readonly text: string | null } {
  const shortcut = notice.claim?.shortcut
  const skipped = shortcut?.kind === "skipped" ? shortcut.reason : null
  const reason =
    skipped === "deleted-original"
      ? i18n.message("note_outcome_shortcutDeleted")
      : skipped === "missing-provenance"
        ? i18n.message("note_outcome_shortcutUnknown")
        : skipped === "target-filled"
          ? i18n.message("note_outcome_shortcutKept")
          : null
  const dropped = notice.dropped > 0 ? i18n.message(i18n.plural(notice.dropped) === "one" ? "note_outcome_dropped_one" : "note_outcome_dropped_other", { count: i18n.number(notice.dropped) }) : null
  const text = [reason, dropped].filter((part): part is string => part !== null).join(" ")
  return { skipped: skipped !== null, text: text || null }
}
