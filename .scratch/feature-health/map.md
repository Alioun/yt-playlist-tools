# Feature status and recovery on YouTube and YouTube Music

Labels: wayfinder:map

## Destination

Decide how Perchling keeps unaffected actions usable, restores feature status, and reports what **Check now** skipped. Separately, establish which YouTube Music items need a change to the reader.

## Notes

The two fixes can proceed independently. This map ends with decisions and test cases for implementation.

- Review every feature on both sites. If Perchling cannot read one item, skip that item and keep the others usable. Record the failure and explain a failed click or key press.
- Keep **Check now** read-only. Distinguish an untested read from a successful one in Settings and the copied diagnostics report.
- Require a reproducible example before expanding the Music items Perchling accepts. An unreadable pointed-at item must never redirect an action to the playing song.
- Follow the [glossary](../../GLOSSARY.md), [Music targeting rules](../rebuild/spec/03-youtube-music.md#5-the-playing-song-and-the-pointed-at-item), [feature status rules](../rebuild/spec/04-features-accounts-data.md#52-status), and [on-device diagnostics policy](../../docs/adr/0005-breakage-caught-on-device-fixed-by-releases.md). Use Wayfinder with `research` and pstack's `how` for evidence, and `grilling` for product decisions.

### What the report establishes

On Firefox 162 for Windows, [Perchling 1.5.0.277](https://github.com/Alioun/yt-playlist-tools/actions/runs/49409207331) recorded one `unrecognised` signal for `page-read.item-info`. Quick actions and Quick-action shortcuts both showed **Not working**. The account, cast state, and playing song checks passed.

Both features [require the same item read](../../src/shared/features/registry.ts). Perchling has [one route for that read](../../src/page/routes/music.ts). A rejected item can therefore [stop both features in that tab](../../src/background/monitor/derive.ts). [Check now](../../src/background/compose/diagnostics.ts) skips reads that need an item.

## Decisions so far

- [Which Music items can trigger this signal?](issues/01-music-evidence.md) All four item families can trigger it. A valid header and three rejected variants produced the same redacted outline.
- [Where can one failure disable unrelated work?](issues/02-failure-scope.md) The Music controls, Queue button, and Card menu can stop before they try the next item. Gather can block a destination across tabs.
- [When should a failure change feature status?](issues/04-feature-status.md) Item failures alone never change status. A confirmed shared failure warrants **Not working** only when no enabled action works.
- [What proves a feature works again?](issues/05-recovery.md) One newer success in the affected tab clears only the matching failure. Recheck during normal use and never replay a past action.
- [Which skipped reads should Check now name?](issues/06-untested-reads.md) Count only attempted reads. Explain skipped routine reads and untested reads tied to current problems. Keep cleared signals in report history.
- [Reproduce a failure on a supported Music item](issues/07-music-example.md). Perchling rejects a podcast episode's row and header even when both queue commands match its play button. The original item remains unidentified.
- [Which Music items should Perchling recognise or skip?](issues/03-music-recognition.md) Offer each verified queue action on episode rows and headers. Skip the item if targets conflict. Log every readable episode menu that offers neither command.

## Not yet specified

## Out of scope

- This map covers planning. Implementation and release follow separately.
- Automatic uploads, raw page data in reports, and running actions to test them would violate the diagnostics policy.
