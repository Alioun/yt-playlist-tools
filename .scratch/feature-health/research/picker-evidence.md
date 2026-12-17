# Why Music can report a saved song and a rejected choice

The picker reports two separate results. YouTube Music acknowledged adding the song. Perchling then tried to remember where to save future songs. The second message means the picker received no confirmation. **The destination can already be stored.** Both YouTube sites share this behavior.

## A reproduction in one tab

I reproduced the reported row with the rendered picker on both sites, with sync off and no competing writer.

1. Open the quick-save chooser with no destination. Find a playlist that does not contain the item.
2. Click its **pin** first. The store confirms the destination. The source updates the previous destination it will send on the next request. The model updates the pin but leaves the checkbox empty. No song has been added yet. See [the pin handler](../../../src/shared/picker/model.svelte.ts#L263-L278) and [the source's two setters](../../../src/site/popovers/source.ts#L135-L145).
3. Click the same row. The site accepts one add. The chooser then asks to store the destination that the pin just set. The [store returns `unchanged`](../../../src/background/store/accounts.ts#L115-L126). The [background maps that to `unconfirmed`](../../../src/background/router/first-run-results.ts#L72-L100), and the [page maps it to `invalid`](../../../src/site/popovers/source.ts#L21-L24).
4. The row shows the saved message followed by "This choice wasn't accepted. Refresh playlists and try again." The checkbox is empty, the pin is pressed, and **Undo** and **Try again** appear. Retry after refresh repeats the refusal. Undo removes the item. The destination survives.

The row alone cannot establish that the user clicked the pin. [Hover or focus also shows an unpressed pin](../../../src/ui/picker/PlaylistRow.svelte#L145-L156). The [picker heading](../../../src/ui/picker/text.ts#L127-L137) would distinguish a quick-save choice from a shortcut assignment.

## What each action writes

| Action | Item | Remembered choice |
|---|---|---|
| [Music's first Save](../../../src/site/features/music-actions/feature.ts#L123-L136) or [YouTube's first quick-save](../../../src/site/features/quick-save/feature.ts#L212-L233) | Add first | Music uses `musicSave`. YouTube uses `quickSave`. |
| Choose for a shortcut on [Music](../../../src/site/kit/music/quick.ts#L331-L342) or [YouTube](../../../src/site/features/shortcuts/www.ts#L65-L93) | Add first | Both use the same shortcut's target. Pinning the row first still allows a new shortcut assignment. |
| Pin in either picker | None | Set this site's quick-save destination, even in a shortcut chooser. |
| [One-off save](../../../src/shared/picker/model.svelte.ts#L464-L475) | Add or report existing membership | None. The [popup save sheet](../../../src/ui/popup/SaveSheet.svelte#L9-L17) also uses this mode. |

The [page source](../../../src/site/popovers/source.ts#L30-L85) sends `tab.add`. The [background checks the tab](../../../src/background/compose/actions.ts#L314-L320). [AddFlow checks recent adds and membership](../../../src/background/add-flow/add-flow.ts#L297-L326), then sends [Music's save or YouTube's add](../../../src/background/add-flow/requests.ts#L94-L121). Both use the [playlist edit request](../../../src/page/gateway/requests.ts#L30-L35) and [success parser](../../../src/page/parsers/playlists.ts#L274-L285).

For a new add, the source requires an Undo handle. The [chooser saves that handle on refusal](../../../src/shared/picker/model.svelte.ts#L477-L514). [The row](../../../src/ui/picker/PlaylistRow.svelte#L29-L43) then displays [both messages](../../../src/ui/picker/text.ts#L163-L166) and [both actions](../../../src/ui/picker/PlaylistRow.svelte#L107-L112). An existing membership offers no Undo. [Creating a playlist on the page](../../../src/site/popovers/source.ts#L93-L96) also supplies no Undo. The [checkbox](../../../src/shared/picker/model.svelte.ts#L623-L647) means selected destination in choose mode and item membership in save mode.

## Other offline results

Each case below ran on both sites. The [destination handler](../../../src/background/compose/actions.ts#L428-L439) sends the opening setup state and previous target to the [store planner](../../../src/background/store/setup-edit.ts#L157-L172). It checks whether setup exists and, for an existing setup, whether that target changed. A deleted shortcut also fails this check.

| Synthetic condition | Store and picker result |
|---|---|
| Fresh setup, or existing setup with an empty target | The choice committed. A successful add can [request a mark clear](../../../src/background/compose/actions.ts#L120-L125), but [clearing a mark cannot create setup](../../../src/background/store/setup-edit.ts#L243-L261). The add alone never made the fresh setup stale in these runs. |
| Another action creates setup after opening, even for an unrelated field | The picker still expects no setup. The owner returns `stale` for setup, including when the other write occurs between add and choice. |
| Another action replaces the same target in existing setup | The owner returns `stale` for the destination and preserves the other choice. An unrelated field change in existing setup allowed the choice. |
| Drop the destination request before delivery | The page reports `unavailable`. Retry commits when delivery resumes. |
| Deliver the request, then drop its successful reply | The destination persisted. The page reports the same `unavailable`. Retry now fails the setup or destination check. Dropping the **add** reply instead produced a save failure and no choice request. |
| Reject the local write before or after applying it | Before application the choice was absent and the reply was `rejected`. After application it persisted and the reply was `unconfirmed`. Both blocked another write on the same owner. |

The [caller falls back on missing answers](../../../src/site/core/actions.ts#L78-L108). [Local readback](../../../src/background/store/setup-edit-execution.ts#L103-L129) distinguishes failed writes from uncertain ones. The [owner records uncertainty](../../../src/background/store/owner-setup.ts#L184-L190) and [blocks later choices](../../../src/background/store/owner-accounts.ts#L86-L93). The page collapses these causes into [one error](../../../src/ui/picker/text.ts#L64-L69). Private, sync-full and update-needed refusals have separate wording.

## What recovery changes

- **Refresh** updates [Music membership or the playlist list](../../../src/shared/picker/model.svelte.ts#L391-L462). YouTube refreshes the list. Neither replaces the open source's expected setup. Even without a YouTube tab for [missing Music checks](../../../src/background/compose/actions.ts#L285-L309), the synthetic Music save and choice succeeded.
- **Try again** [activates the same row](../../../src/ui/picker/PickerPanel.svelte#L76-L96). The chooser reuses the saved outcome and retries only the destination. Each stale retry sent zero additional adds. A refused pin on that row [replaces its status](../../../src/shared/picker/model.svelte.ts#L535-L538), hiding both actions until another row click retries the choice.
- **Undo** uses [the original add record](../../../src/background/add-flow/add-flow.ts#L675-L705) to [remove the entry if needed](../../../src/background/add-flow/add-flow.ts#L727-L743). It never clears a destination. [Failure hides Undo and keeps retry](../../../src/shared/picker/model.svelte.ts#L355-L371).
- **Close and reopen** creates a [new model from the current tab view](../../../src/site/popovers/picker.ts#L50-L69). Closing [releases unheld handles](../../../src/site/popovers/picker.ts#L84-L102). A fresh view showed the committed choice after a lost reply. After a stale refusal, selecting again with an updated view returned `already-in` and committed the choice. Reopening loses the row's retry state. It depends on [view delivery](../../../src/background/tab-view/publication.ts#L19-L30) and a new membership or recent-add check.

In private windows the item saved, the [picker skipped the choice](../../../src/shared/picker/model.svelte.ts#L500-L513), and pinning was unavailable. Loss of [page authority](../../../src/site/popovers/picker.ts#L61-L65) after the add also skipped the choice. A changed background account with a still-authorized page produced `unavailable` and [blocked Undo](../../../src/background/compose/actions.ts#L329-L341).

The [popover closes on a skip](../../../src/site/popovers/picker.ts#L106-L124). Only the private skip has dedicated feedback. The unauthorized skip can reach the success toast when feedback is enabled. That last risk follows from the code. I did not reproduce a live account switch.

## Evidence and limits

I connected the [synthetic tab and store](../../../src/background/compose/actions.bun-test.ts#L39-L247) to the page source, model and [rendered panel](../../../src/ui/picker/picker.bun-test.ts#L615-L662). The temporary tests used the [in-memory projection](../../../tools/fixtures/tab-projection/harness.ts#L94-L146), reflected removals in fake membership, interleaved a second destination call, withheld transport replies and injected [write faults](../../../tools/fixtures/account-removal-execution/run.ts#L140-L161). I checked the row, site jobs and stored fields separately. No live service or user data was involved.

All 53 temporary cases and 159 existing tests passed. The following command reruns the existing coverage. The temporary cases are described above. No trace establishes the original action, the reply the page received, or what persisted in the reported incident.

```sh
bun test --no-env-file --conditions=browser --isolate \
  ./src/site/popovers/source.bun-test.ts ./src/shared/picker/model.bun-test.ts \
  ./src/ui/picker/picker.bun-test.ts ./src/background/compose/actions.bun-test.ts \
  ./src/background/store/setup-edit.bun-test.ts ./src/background/store/setup-edit-execution.bun-test.ts
```
