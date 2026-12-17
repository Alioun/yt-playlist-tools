# Why does a Music quick action prompt the user to leave the page?

Type: research
Status: resolved
Labels: wayfinder:research
Part of: [Feature status and recovery on YouTube and YouTube Music](../map.md)

## Question

The user reports that clicking any Perchling button on a YouTube Music card prompts the user to leave the page. One screenshot shows **Play next** over the artwork. The other shows **Leave Page** and **Stay on Page**. Leaving interrupts the action. Dismissing the prompt lets it work. YouTube Music's own Play button works without a prompt or reload.

Can one click both run a quick action and activate the card underneath it? Trace the button, the card's links and handlers, and any navigation the action itself requests. Compare Play next and Add to queue with native Play and the equivalent shortcuts. Separate an attempted departure from a completed navigation or reload.

Use synthetic cards and offline checks. Record whether navigation starts, whether the intended action runs and how many times it runs. Check what happens when the page stays open. Distinguish a reproduced mechanism from a hypothesis about the reported page. Keep screenshots, titles, URLs and account data out of the evidence.

## Answer

The [offline card tests](https://github.com/Alioun/yt-playlist-tools/blob/b02821ca66a18680792a632bbe9fa018ec0413b2/.scratch/feature-health/research/music-card-navigation.md) reproduced one way a click can both request navigation and queue the item. The cause of the reported prompt remains open.

The test added a card handler that opened the link during capture, before the click reached [Perchling's button](../../../src/site/features/music-actions/host.ts#L57-L86). The button stopped the click from traveling back up the page. The handler had already requested navigation. Keeping the page open let the queue action finish once.

Without that added handler, each queue button and its shortcut inserted the item once without requesting the link. The test covered links beside and around the buttons. The test environment cannot establish how Firefox handles a wrapping link or which handlers YouTube Music runs on the reported card.

An empty queue has a separate path. If the menu command is unavailable, Perchling can [ask Music to start playback](../../../src/page/gateway/music-queue.ts#L209-L215). That request alone gives no evidence that the browser left the page. The [release checks](16-launch-checks.md) still require verification in Firefox.
