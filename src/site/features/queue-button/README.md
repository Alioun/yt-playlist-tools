# Thumbnail Add to queue button

`queueButton` is the FeatureHost definition for the `queue-button` feature on YouTube (YT-Q-01 to YT-Q-10, UI-YT-07 to UI-YT-13 and UI-YT-15).

## Add to playing queue

Click the thumbnail button to send a video to an existing YouTube queue. Right-click the button for **Add to queue in this tab**. The watch menu offers both actions. A playing queue takes priority over paused queues. Perchling asks which queue to use when several play, only paused queues qualify or a tab fails to answer.

The background worker checks the source card, browsing context, viewer, destination document and queue again before each edit. A second click while a choice is open sends nothing. If YouTube does not identify a new entry, **Check queue** reads the original queue. An existing copy alone cannot prove who added it. Undo needs the exact new entry and uninterrupted evidence that it has never played.

The optional browser menu uses only the clicked link. The popup in the original tab handles choices and Undo. A separate browser permission enables generic notifications. Private windows always use the toolbar badge.

## Lifetime

Construction and definition are inert. `start` runs only while the current qualified TabView enables `queue-button`. It leases the overlay's `queue` slot, tracks Items (which shares the one Pointer lease), and registers one delegated `pointerover`, `focusin`, `pointerout` and `fullscreenchange` listener on the document. Everything belongs to the FeatureHost Scope. Turning the feature off, a null view after account change or orphaning, or host disposal releases all of it. The next enable starts a fresh lifetime with empty item state.

## Services

`QueueButtonServices` names only real collaborators. `items` is `WwwItems`. `page` is the PageLink `run`, `watch` and `onState`. `feedback` is a FeedbackSession, so toasts use the existing toaster, the core Undo key and its hidden and fullscreen policy. `overlay` is the shared overlay kit. `text` is `queueButtonText` from `shared/copy`. `notices.wouldAct` is a required collaborator. The core binds it to the YT-BRK-02 notice policy (once per session, 60 ms batching, first visible tab). The callback is not a Monitor receipt.

## Local item state

`model.ts` holds the five states as a discriminated union. A state belongs to the video within the page view, so two cards with one video share Added and a recycled renderer shows its new video's state. Navigation, a PageLink state change or a fresh lifetime resets the view. Each render re-recognises the shown card with Items' own `recogniseWwwItem` and conceals the overlay when identity changed.

| State | Glyph | Click |
| --- | --- | --- |
| Idle | queue | Adds |
| Busy | spinner | Ignored |
| Added | check | Ignored until navigation or a successful Undo |
| Unconfirmed | dots in a circle | Sends again, only on that click |
| Failed | error, 1.5 s, then Idle | Ignored |

## Local answers

`queueAdd` targets the recognised card, names the clicked video and carries no account pin, so signed-out tabs and missing account keys still add. The gateway adds that video and no other. YouTube reuses a card's element, and an add can wait behind an earlier queue edit. If the card already holds another video when the job arrives, the gateway answers `unavailable`, which renders Failed. Filters, skips, membership and AddFlow are never consulted. Only `confirmed: true` renders Added. `confirmed: false` and the PageLink deadline both render Unconfirmed. Other failures render Failed. A noisy confirmed add stands without our toast, and the gateway records `quiet-route-noisy`. Confirmed quiet success shows `Added “{title}” to the queue` when Show feedback is on, with Undo only when the gateway returned the exact `{listId, setVideoId}`. Unconfirmed and failed toasts show regardless of Show feedback. Undo calls `queueUndo` with the captured entry, closes the toast and returns that video to Idle on success, and reads "Couldn't undo." otherwise. A result after disposal changes nothing. A result after navigation still answers with its toast but leaves the new page view's state alone.

## Placement

The button sits in the thumbnail corner that the `corner` option names, top-right by default, 4 px in. It never draws on a row of YouTube's queue panel, whose video is already queued. A playlist's panel rows keep it. A change to the option moves a shown button at once. The overlay host sits right after the card's thumbnail link, 4 px into its offset box, and moves into search's inline preview while that preview covers the thumbnail. When YouTube shows its own queue control, Perchling moves the top-right button to the top left. Placement re-checks at 150 ms and 900 ms after each hover, and the preview is observed only while it holds the host. Moving to another card cancels the old checks. The button never takes focus, uses `aria-disabled` rather than `disabled` to keep the tab order, and the host stops only its own click events from reaching the card.

## End screens

While YouTube's queue panel shows (`ytd-playlist-panel-renderer[playlist-type='TLPQ']`), the feature takes a plain, trusted left click on an end-screen video. That covers the suggestion grid, its older wall and the creator's end-screen videos. YouTube would put the clicked video behind the next queued entry and play it, so that entry gets skipped. The feature stops the click and runs `queuePlayNext`. The gateway adds the video to the queue's list, moves the new entry after the playing one, refreshes the panel and runs that row's own command, so the video plays and the rest of the queue follows in order. While YouTube's display row for the first video plays, the move has no predecessor and the entry leads the list. Lists, mixes, modified clicks and clicks without a queue stay YouTube's. An `unavailable` answer means the gateway sent nothing, because the panel was unreadable, the playing row unknown or the video already queued, so the feature replays the click for YouTube. Any other failure shows the queue's unconfirmed or failed toast, since the add may already have landed.

The button also shows on those end-screen videos while the queue panel shows. The overlay host sits beside the card's link, one layer above it, since the creator's end-screen links carry their own z-index. An end card has no card data, so the button's `queueAdd` carries no target, and the gateway adds the named video to the queue's list with the same quiet edit. Without a queue panel that add is `unavailable`. The button appends, like the thumbnail button, and leaves the playing video alone.

## Not proven

The queue glyph path, colours, sizes and tooltip styling are unmeasured against the live site. `[aria-label='Add to queue']` is the spec's English label, so detection of YouTube's own button is unproven in other locales. The gateway, PageLink, Pointer and Items remain unqualified after evidence loss.
