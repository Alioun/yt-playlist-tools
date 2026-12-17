# Can a Music card click also start navigation?

A synthetic card handler that opened the link during capture produced one link request and one queue insert. Keeping the page open let the action finish once. **The cause of the reported prompt remains unknown.** A leave prompt indicates an attempted departure. It cannot establish a completed navigation or reload.

## What receives the click

The [card feature](../../../src/site/features/music-actions/feature.ts#L228-L245) appends `pp-music-actions` to the first `ytmusic-item-thumbnail-overlay-renderer` inside a two-row card. It never checks for a wrapping link. The [existing fixture](../../../tools/fixtures/music-quick/search-row.ts#L16-L22) puts the host beside the link and Play. A sibling link is outside the click path. The [buttons](../../../src/site/features/music-actions/skin.ts#L29-L31) receive pointer input while gaps pass it through.

Each [shadow button](../../../src/site/features/music-actions/host.ts#L57-L86) has `type="button"` and [starts one action unless busy](../../../src/site/features/music-actions/feature.ts#L169-L188). The host calls `stopPropagation()` after ancestor capture and skips `preventDefault()`. An uncanceled click alone cannot prove default activation of an ancestor link.

## Offline reproduction at `3e3b2b0f4c9e`

Use the [card setup](../../../src/site/features/music-actions/music-actions.bun-test.ts#L34-L88) with [real quick actions and a fake queue](../../../tools/fixtures/music-quick/specimens.ts#L195-L223). Hover a synthetic card with a link beside the overlay, then repeat with the link around it. Dispatch one bubbling, composed, cancelable click or one matched key per fresh case. Stub `open` on the anchor's owning window. Count link requests and queue jobs after promises settle.

| Input | Link requests | Queue inserts | Result |
|---|---:|---:|---|
| Play next or Add to queue, either layout | 0 | 1 | Correct position and check mark |
| Either shortcut | 0 | 1 | Canceled keydown, no card click |
| Synthetic Play beside the link | 0 | 0 | Play ran once |
| Synthetic Play inside the link | 1 | 0 | Play ran once. Canceling the click blocked the link. |
| Direct link click | 1 | 0 | Canceling the click blocked the link. |
| Either queue button with an added card capture listener calling `link.click()` once | 1 | 1 | The check mark appeared. Canceling the original Play next click came too late. |

The card and any wrapping link saw ordinary queue clicks once during capture and never during bubbling. The Play next icon gave the same result. [Happy DOM 21.0.4](../../../package.json#L52) checks ancestor links during bubbling in `HTMLAnchorElement.dispatchEvent`. Stopping bubbling hides this path in the model. Browser default activation, hit testing, Music's native Play and card handlers, and the dialog remain unverified.

## Navigation requested by the action

The [key handler](../../../src/site/core/keys.ts#L152-L164) runs [the shortcut](../../../src/site/features/music-keys/feature.ts#L37-L41) without a click. For the same pointed card, [both inputs](../../../src/site/kit/music/quick.ts#L401-L412) request [one insert](../../../src/site/kit/music/quick.ts#L207-L231), after the current song or at the end. Neither issued a navigation job, location assignment, or reload. [Mix, album, and artist](../../../src/site/kit/music/quick.ts#L356-L368) explicitly request navigation.

The [gateway](../../../src/page/gateway/music-queue.ts#L257-L279) tries [Music's menu command](../../../src/page/adapters/live-music.ts#L109-L113) first. For each position, the [fake menu](../../../src/page/music-gateway.specimens.ts#L134-L154) and populated queue replay each added one item without requesting navigation.

With the menu unavailable and the queue empty, [replay](../../../src/page/gateway/music-queue.ts#L209-L225) called [Music's navigation handler](../../../src/page/adapters/live-music.ts#L134-L136) once per case. The [stub](../../../src/page/music-gateway.specimens.ts#L182-L188) started a queue with one item. Without a valid `queueTarget.onEmptyQueue`, replay failed with zero navigation calls and zero inserts. The playback request alone cannot establish a document departure.

All 76 focused tests passed with `bun test ./src/site/features/music-actions/music-actions.bun-test.ts ./src/site/features/music-keys/music-keys.bun-test.ts ./src/site/kit/music/quick.bun-test.ts ./src/page/music-gateway.bun-test.ts`.
