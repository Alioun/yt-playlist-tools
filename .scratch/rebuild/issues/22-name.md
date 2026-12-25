# What is 2.0 called?

Type: grilling
Status: resolved
Labels: wayfinder:grilling
Part of: [Rebuild (2.0)](../map.md)

## Decision (2026-10-20)

**Perchling for YouTube™,** on both stores. The user picked it on 2026-10-20 from round 5's finalists, after five rounds and about 580 names.

- **Where it goes:**
  - the manifest `name` and both store names: "Perchling for YouTube™" (22 characters);
  - `short_name` and the product's own pages: "Perchling", with no ™ where YouTube isn't named.
- **What stays:** AMO's slug `youtube-playlist-tools`, the gecko ID, and the repo's name and Pages URL ([ADR-0011](https://github.com/Alioun/yt-playlist-tools/blob/d49a93e9c76385e61a2e3ced964401ac81887f01/docs/adr/0011-betas-from-github-pages.md)). Recorded in [ADR-0013](../../../docs/adr/0013-named-perchling-for-youtube.md).
- **The other questions:** AMO matches Chrome. Round 1's attribution line stays as written. The icon and store images follow round 1's brief, with the icon settled as Perch.
- **Why:**
  - One soft word for a small bird on its perch. It matches the Perch icon ([ticket 34](34-icon.md)) without a pun.
  - It doesn't tie the product to playlists, so the queue, YouTube Music and Gather tabs keep room. The store summaries carry "playlist" early.
  - It's clean under round 2's strict rules.
- **The checks** (round 5, 2026-10-20; [research](../../../docs/research/naming-round-5.md)):
  - **Clean:** no listing on Chrome, AMO or Edge, no app on the App Store or Google Play, no mark on USPTO or WIPO Madrid, nothing on the web. GitHub has only a 1-star desktop-pet repo.
  - **The cost:** a fused "Perch-" word reads close to the Perch brands, rated medium: Edge's "Perch" picture-in-picture extension, Perch Reader's registered PERCH mark, and Chrome's seven "Perch" extensions.
  - **Domains:** `perchling.com` is taken; `perchling.app` was free.
- **Waived on 2026-12-25:** the professional trademark search before launch, the EU above all. The user accepted the risk of a later rename. TMview and EUIPO were blocked in round 5, so no EU mark was checked for "Perchling", and neither were UKIPO, DPMA, IP Australia, Singapore or WIPO's Global Brand Database. If a prior mark forces a rename, the user picks again from round 5's finalists; the swap stays mechanical.
- **Applied:** the spec's [R141–R144](../spec/resolutions.md#the-name-perchling-r141r144), ADR-0013, the glossary's title, and notes in tickets [14](14-in-page-controls.md), [15](15-popup-and-settings.md) and [19](19-upgrade-and-rollout.md). Round 1's "After the user confirms" steps are done.

## Question

The Chrome Web Store won't accept "YouTube Playlist Tools": Google's branding rules forbid its trademarks as an extension's name and require "… for YouTube™" plus an attribution line ([ticket 03](03-store-policy.md)). Another developer's Chrome listing already uses exactly that name. AMO allows the current name, but Google can still file a takedown there.

Decide:
- the 2.0 name on both stores;
- whether AMO keeps the old name or both stores match;
- the attribution line;
- how the icon and store images avoid imitating YouTube's look and feel.

## Round 5 (2026-10-20)

> **Settled by the [Decision](#decision-2026-10-20) above (2026-10-20).** Kept for the record. The user picked A2, Perchling.

The user's answer to round 4: "what about something with perch". The icon is now **Perch** ([ticket 34](34-icon.md)): a pigeon perched on top of a shelf of pigeonholes with filed cards. They like the pigeon, and they disliked clunky puns.

**PROVISIONAL, pending the user's choice. This round supersedes round 4 below.**

Full screening: [`docs/research/naming-round-5.md`](../../../docs/research/naming-round-5.md). All checks ran on 2026-10-20 with round 2's strict rules, and with round 4's weighed overlaps wherever "Pigeon" appears.
- **What ran:** the three extension stores, GitHub, USPTO, WIPO Madrid, the App Store, Google Play, the web and RDAP.
- **What didn't:** TMview and EUIPO, still blocked at 05:40. UKIPO, DPMA, IP Australia, Singapore and WIPO's Global Brand Database stay unchecked.

- **Screened 56 perch-based names.**
- **Bare "Perch for YouTube™" collides:**
  - Chrome already has seven extensions called "Perch", two of them bookmark tools.
  - Edge has "Perch – Picture in Picture for every video", a YouTube video tool updated last week.
  - Four companies hold live US PERCH marks for software. The closest is GM Labs' registered PERCH for Perch Reader, an app that reads, organises and stores saved content. Its goods border ours.
  - `perch.com` and `.app` are taken.
  - The brief's names are minor: Perch CMS looks dormant, the 2015 Perch home-security app is gone, Perch Energy's marks cover solar, and Perch Credit is now Altro.
- **Do compounds escape?**
  - **"Playlist Perch" and "Perch + word" don't.** "Perch" stays the brand word, so the Edge listing and Perch Reader's mark still apply. Round 2 rejected Playlist Perch for this.
  - **Adjective + Perch (Plump, Snug) mostly doesn't.**
  - **"Pigeon Perch", "Pigeon's Perch" and "Pigeon Shelf" do:** the pair is the brand.
  - **Derived words (Perchling, Perchy, Percher)** escape the strict rule but read close to the Perch brands (medium).
  - This is the round's judgment call, so the finalists come in two groups.

### Finalists

Ratings: Pigeon overlaps are PigeonPod / `playlist-pigeon` / Pigeon Music. Perch overlaps are the Edge "Perch" PiP extension / Perch Reader and the PERCH marks / Chrome's seven "Perch" extensions. Other checks (2026-10-20): no listing, app, same-name repo or mark for any finalist.

| # | Store name | Chars | Tone | Perch icon fit | Pigeon | Perch | `.com` / `.app` |
|---|---|---|---|---|---|---|---|
| A1 | Pigeon Perch for YouTube™ | 25 | Warm, plain | Exact | medium / none / low | low / low / low | taken / free |
| A2 | Perchling for YouTube™ | 22 | Soft, coined | Good | — | medium / medium / medium | taken / free |
| A3 | Pigeon Shelf for YouTube™ | 25 | Tidy | Exact | medium / none / low | none | free / free |
| A4 | Pigeon's Perch for YouTube™ | 27 | Cosy | Exact | medium / none / low | low / low / low | taken / free |
| A5 | Perchy for YouTube™ | 19 | Cute | Good | — | medium / medium / medium | taken / taken |
| A6 | Percher for YouTube™ | 20 | Plain, odd | Good | — | medium / medium / medium | taken / taken |
| B1 | Plump Perch for YouTube™ | 24 | Warm, cute | Good | — | medium / medium / medium | free / free |
| B2 | Playlist Perch for YouTube™ | 27 | Descriptive | Good | — | medium / medium / medium | free / free |
| B3 | Snug Perch for YouTube™ | 23 | Cosy | Good | — | medium / medium / medium | free / free |
| B4 | Perch Shelf for YouTube™ | 24 | Tidy | Exact | — | medium / medium / medium | taken / free |
| B5 | Perch Tray for YouTube™ | 23 | Office-like | Fair | — | medium / medium / medium | free / free |

A = clean under round 2's strict rules. B = pass only if the Edge "Perch" listing is weighed rather than auto-killed.

**"Playlist" in the summary:** every name but Playlist Perch relies on the drafted summaries in spec 08 §9.1, which already lead with "Watch Later or any playlist".

### Top three

These are recommendations; the choice is yours.

1. **Pigeon Perch for YouTube™.**
   - The icon in two words: warm, plain, no pun.
   - Clean under the strict rules.
   - **Cost:** "Pigeon" leads, so the PigeonPod overlap is medium.
2. **Perchling for YouTube™.**
   - One soft word, clean under the strict rules.
   - **Cost:** it reads close to the Perch brands.
3. **Plump Perch for YouTube™.**
   - Round 4's favourite word, and both domains are free.
   - **Cost:** it's in group B, so it carries the judgment call.

**Close behind:** Pigeon Shelf (exact icon match, no Perch overlap) and Playlist Perch (descriptive, group B).

### What's left

- **The user picks a name.**
- **Before launch,** a professional search should cover the EU and the registers that didn't run.
- **Round 1's "After the user confirms" steps apply** with the chosen name. The icon is ticket 34's Perch.

## Round 4 (2026-10-20)

> **Superseded by round 5 above (2026-10-20).** Kept for the record. The user moved to a perch-based name.

The user rejected round 3: "those are all awful, pigeon should be the direction". So the name is led by the bird. Short, warm names that sound like a product win over puns. The PigeonPod overlap is weighed, not treated as an automatic kill.

**PROVISIONAL, pending the user's choice. This round supersedes round 3 below.**

Full screening: [`docs/research/naming-round-4.md`](../../../docs/research/naming-round-4.md). All checks ran on 2026-10-20.
- **What ran:** the three extension stores, GitHub, USPTO, WIPO Madrid, the App Store, Google Play, the web and RDAP.
- **What didn't:** EUIPO joined TMview behind the same firewall this round, so EU marks weren't checked today. UKIPO, DPMA, IP Australia, Singapore and WIPO's Global Brand Database stay unchecked.

- **Screened 64 pigeon-led names.** 11 finalists pass everything else under round 2's strict rules.
- **The overlaps, weighed:**
  - **PigeonPod** is the one that counts. It's a commercial YouTube-to-podcast service (self-hosted, plus paid plans at $6.90–$10.90 a month) with 1,196 stars, releasing monthly. It isn't a browser extension and holds no mark, so the risk is confusion, not law.
  - **`playlist-pigeon`** has 0 stars and no commits since 2022-05-29. It was never launched.
  - **Pigeon Music** is an Android Latin-radio app (5K+ downloads).
  - **PigeonCast** turned up too: a casting app (100K+ downloads) with a registered US mark PIGEONCAST in class 9. It weighs most against "Pigeon" plus a media word.
- **Playlist Pigeon, re-checked today:** clean on every store, both app stores, GitHub, USPTO, Madrid and the web; `playlistpigeon.com` and `.app` are free. Overlaps: PigeonPod medium, `playlist-pigeon` low, Pigeon Music low. **Honest rating: low to medium, workable.** Legal risk is low; the confusion risk comes from PigeonPod. The Cabinet-bird icon keeps clear of PigeonPod's striped-wing pigeon.
- **Bare "Pigeon for YouTube™" collides anyway:**
  - Chrome already has a "Pigeon" listing (97 users);
  - live PIGEON software marks exist in the US;
  - Mo Willems' THE PIGEON! is a live mark that includes videos.

### Finalists

Overlap columns are PigeonPod / `playlist-pigeon` / Pigeon Music. PigeonCast is low for every name with "Pigeon" in it, except Pigeon Queue (medium). Other checks (2026-10-20): no listing, app, same-name repo or mark for any finalist.

| # | Store name | Chars | Tone | Overlaps | Room for queue, YouTube Music, gathering | `.com` / `.app` |
|---|---|---|---|---|---|---|
| 1 | Plump Pigeon for YouTube™ | 25 | Warm, cute | low / none / low | Yes | free / free |
| 2 | Pigeon Courier for YouTube™ | 27 | Dependable | medium / none / low | Yes | taken / free |
| 3 | Playlist Pigeon for YouTube™ | 28 | Friendly, descriptive | medium / low / low | Leads with playlists | free / free |
| 4 | Pigeon Desk for YouTube™ | 24 | Tidy | medium / none / low | Yes | taken / free |
| 5 | Pigeon Tray for YouTube™ | 24 | Tidy, office-like | medium / none / low | Yes | free / free |
| 6 | Clever Pigeon for YouTube™ | 26 | Warm, bright | low / none / low | Yes | taken / free |
| 7 | Good Pigeon for YouTube™ | 24 | Warm, pet-like | low / none / low | Yes | taken / free |
| 8 | Pigeon Runner for YouTube™ | 26 | Brisk | medium / none / low | Yes | free / free |
| 9 | Pigeon Queue for YouTube™ | 25 | Functional | medium / none / low | Leads with the queue | taken / free |
| 10 | Pigeonling for YouTube™ | 23 | Soft, coined | medium / none / low | Yes | free / free |
| 11 | Playlist Pidge for YouTube™ | 27 | Casual | low / none / none | Leads with playlists | free / free |

**"Playlist" in the summary:** every name except the two "Playlist …" ones relies on it. The drafted summaries in spec 08 §9.1 already lead with "Watch Later or any playlist".

**The Cabinet-bird icon** ([ticket 34](34-icon.md)) fits best with:
- **Plump Pigeon:** the plump, boxy body is the cabinet.
- **Pigeon Desk:** a pigeonhole desk is the cabinet.
- **Pigeon Courier, Pigeon Tray and Playlist Pigeon:** good fits.

### Top three

These are recommendations; the choice is yours.

1. **Plump Pigeon for YouTube™.**
   - Short, warm, and it sounds like a product.
   - "Plump" leads, so the PigeonPod overlap is the lowest of any "Pigeon" name.
   - Both domains are free, it names no single job, and it matches the Cabinet bird exactly.
2. **Pigeon Courier for YouTube™.**
   - Plain and dependable, and it carries every job.
   - Its cost is a medium PigeonPod overlap.
3. **Playlist Pigeon for YouTube™.**
   - Your original: it says the job and keeps the search word.
   - Its costs: it leads with playlists, and its PigeonPod overlap is medium.

**Close behind:** Clever Pigeon, Good Pigeon and Pigeon Desk.

### What's left

- **The user picks a name.**
- **Before launch,** a professional search should cover the EU and the registers that didn't run.
- **Round 1's "After the user confirms" steps apply** with the chosen name. The icon is ticket 34's Cabinet bird.

## Round 3 (2026-10-20)

> **Superseded by round 4 above (2026-10-20).** Kept for the record. The user rejected the pigeonhole-based names.

The user, after round 2: "I liked the pigeon idea more, but the pigeonhole grid seems cute, what about general pigeonhole thing so were not limited by playlists so to say not to be pigeonholed". So the name builds on "pigeonhole", isn't tied to "Playlist", and winks at "not to be pigeonholed". The icon is a hand-drawn pigeonhole grid.

**PROVISIONAL, pending the user's choice. This round supersedes round 2 below.**

Full screening: [`docs/research/naming-round-3.md`](../../../docs/research/naming-round-3.md). All checks ran on 2026-10-20 with round 2's method and rules.
- **What ran:** Chrome Web Store, AMO, Edge Add-ons, GitHub, USPTO, the App Store, Google Play, the web and RDAP. EUIPO and WIPO Madrid stood in for TMview, which was still blocked.
- **What didn't run:** TMview, UKIPO, DPMA, IP Australia, Singapore's register and WIPO's Global Brand Database. Each was blocked or needs a manual form.

- **Screened 51 names:** 5 bare forms, 28 "Pigeonhole + word" compounds, 10 puns and 8 backup cousins.
- **Bare "Pigeonhole" collides.** Chrome already has a "PigeonHole" listing (a Gmail switcher, 12 users), and Google Play a "Pigeonhole" app. The App Store has "The Pigeonhole" (books), and GitHub has Dovecot's Pigeonhole (100 stars). A personal Spotify app named pigeonhole even does our job with our pun: "finally, being pigeonholed is a good thing. add any song to the perfect playlist in one tap." No live PIGEONHOLE mark blocks it in software classes, so it's crowding more than law. Pigeonholes, Pigeon Hole, The Pigeonhole and Pigeonholed collide too.
- **Pigeonhole Live** (pigeonhole.at; PigeonLab Pte Ltd, Singapore) does audience Q&A and polls for events. No marks turned up on USPTO, EUIPO or WIPO Madrid; Singapore's register couldn't be checked. Different field, so not a collision for the finalists, but it adds weight against the bare name.
- **PigeonPod** brands the bird ("Pigeon" + "Pod"); "pigeonhole" is a different word. Judgment call: low risk, lower with a grid icon. Not a collision.
- **The judgment call:** three hobby repos use "pigeonhole" for music or video (0 to 2 stars, none on a store, no marks). Round 2's word rule would count the 2-star one and fail every "Pigeonhole + word" name. I treat them as notes for compounds. The derived words below don't depend on this.

### Finalists

A = clean under round 2's strict rules. B = clean if the three hobby repos are notes. All suit the pigeonhole-grid icon.

| # | Store name | Chars | How the pun reads | Checks (2026-10-20) | `.com` / `.app` |
|---|---|---|---|---|---|
| A1 | Unpigeonholed for YouTube™ | 26 | The wink in one word: not boxed in, while it boxes everything | Clean everywhere it ran | free / free |
| A2 | Not Pigeonholed for YouTube™ | 28 | The wink spelled out, like a slogan | Clean everywhere it ran | free / free |
| A3 | Pigeonholer for YouTube™ | 24 | "The one who pigeonholes"; no wink | Clean everywhere it ran | taken / free |
| B1 | Pigeonhole Post for YouTube™ | 28 | Post each thing into its slot | Clean; judgment call | free / free |
| B2 | Pigeonhole Desk for YouTube™ | 28 | The desk full of pigeonholes | Clean; judgment call | free / free |
| B3 | Pigeonhole Everything for YouTube™ | 34 | Everything, not just playlists | Clean; judgment call | free / free |
| B4 | Pigeonhole It for YouTube™ | 26 | An order with a grin | Clean; judgment call | free / free |
| B5 | Pigeonhole Box for YouTube™ | 27 | A box of pigeonholes | Clean; judgment call | free / free |
| B6 | Pigeonhole Grid for YouTube™ | 28 | Names the icon | Clean; judgment call | free / free |
| B7 | Pigeonhole Pal for YouTube™ | 27 | A friendly filer | Clean; judgment call | free / free |
| B8 | Pigeonhole Kit for YouTube™ | 27 | "Kit" reads like an SDK | Clean; judgment call | free / free |
| B9 | Pigeonhole Sorter for YouTube™ | 30 | Literal; recalls the "pigeonhole sort" algorithm | Clean; judgment call | free / free |

**Discoverability:** none of these names says "playlist", round 1's search word, so the summaries must find the users.
- Both drafted summaries in spec 08 §9.1 already lead with "Watch Later or any playlist".
- If you want the word in the store name too, use one subtitle, for example "Unpigeonholed: Playlist Saver for YouTube™" (42 chars). It narrows the name back towards playlists, so it's optional.

### Recommendation

1. **Unpigeonholed for YouTube™.**
   - The pigeonhole idea with the wink, not tied to playlists.
   - Clean even under the strict rules, and both domains are free.
   - Icon: the grid with one card popping out of its slot.
2. **Pigeonhole Post for YouTube™,** if you'd rather lead with "Pigeonhole". It accepts the judgment call.
3. **Pigeonholer for YouTube™,** if you want it short.

**Backup** if pigeonhole is dropped: Sorting Desk for YouTube™ is the only cousin that passes.

### What's left

- **The user picks a name.**
- **Before launch,** a professional search should cover the registers that couldn't run, Singapore and the UK above all.
- **Round 1's "After the user confirms" steps still apply** with the chosen name. The icon brief moves to the grid ([ticket 34](34-icon.md)).

## Round 2 (2026-10-20)

> **Superseded by round 3 above (2026-10-20).** Kept for the record. Its finalists stay valid, but the user moved to a pigeonhole-based name.

The user wants to workshop the name again: "list a variety of options for me to choose from with only ones that do not collide". 2.0 now also gathers open YouTube tabs into a queue or playlist ([ticket 31](31-gathertube.md)), so the name's job is broader than filing. The icon follows the name ([ticket 34](34-icon.md)).

**PROVISIONAL, pending the user's choice. This round supersedes round 1's answer below.**

Full screening, with every rejected name and its collision: [`docs/research/naming-round-2.md`](../../../docs/research/naming-round-2.md) (on branch `research/name-round-2`). All checks ran on 2026-10-20.

- **Screened 352 names in five styles:**
  - **18 finalists** pass every check;
  - one near miss has a check unfinished;
  - 196 collide;
  - 64 pass but fit less well;
  - 73 still wait on TMview, which blocked this machine partway through.
- **Checks:** Chrome Web Store, AMO and Edge Add-ons, GitHub, USPTO, TMview, the App Store, Google Play, a web search, and RDAP for `.com` and `.app`.
  - **New this round:** marks matching a name's main word are read for their goods, and GitHub is searched for the main word next to "youtube", "music" and "playlist".
- **Round 1's pick fails now.** "Pigeon" is the brand of [PigeonPod](https://github.com/aizhimou/pigeon-pod), an active tool that turns YouTube channels and playlists into podcasts (1,195 stars, pigeonpod.cloud). Two smaller hits add to it: GitHub's `playlist-pigeon` (a playlist converter) and Google Play's "Pigeon Music". Round 1 missed all three.
- **Round 1's runner-up, Playlist Courier, still passes.**

### Finalists

Style key: Plain = descriptive, Tool = tidy and tool-like, Mascot = an animal, Coinage = a short made-up word, Playful = light. Chars count the full store name. Every icon idea is hand-drawn vector work with no YouTube red and no play shapes.

| # | Store name | Style | Chars | Why it fits | Icon | Nearest thing found |
|---|---|---|---|---|---|---|
| 1 | Playlist Courier for YouTube™ | Plain | 29 | Carries each video or song to the right playlist or queue | List card with speed lines | "Courier Web", an AI sidebar (Chrome, 8 users) |
| 2 | Playlist Postie for YouTube™ | Plain | 28 | The friendly postman: right box, stray tabs collected | Card going into a mail slot | Nothing; "postie" is less known in the US |
| 3 | Playlist Bellhop for YouTube™ | Plain | 29 | Takes what you hold to the right room when you ring | Pillbox cap | BELLHOP marks for a moving app and a voice device |
| 4 | Playlist Satchel for YouTube™ | Plain | 29 | One bag for everything worth keeping | Buckled satchel | SATCHEL marks for school software |
| 5 | Playlist Roundup for YouTube™ | Plain | 29 | Rounds up what you watch, and stray tabs | Rope loop round list lines | "One-Click Tab Round Up" (Chrome, 22 users) |
| 6 | Save, Queue & Gather for YouTube™ | Plain | 33 | Three jobs in plain words | None that isn't YouTube's Save glyph | Nothing; omits auto-add and "Playlist" |
| 7 | Playlist Mailroom for YouTube™ | Tool | 30 | The sorting room; keeps round 1's pigeonhole idea | Pigeonhole grid | One MAILROOM mark, for HR software |
| 8 | Playlist Quickfile for YouTube™ | Tool | 31 | Files it in one action | Folder tab with a lightning notch | QuickFile, a UK accounting product |
| 9 | Playlist Hotbar for YouTube™ | Tool | 28 | Quick slots: named keys, one click | Row of slots, one lit | Nothing; says less about auto-add |
| 10 | Playlist Sheepdog for YouTube™ | Mascot | 30 | Herds what you watch, rounds up tabs | Collie's head in profile | The band The Sheepdogs |
| 11 | Playlist Bowerbird for YouTube™ | Mascot | 31 | Collects and arranges treasures | Bird beside a small arch | The band Bowerbirds |
| 12 | Playlist Stork for YouTube™ | Mascot | 27 | Delivers each video to the right home | Stork with a list card | STORK marks for baby monitors |
| 13 | Listbird for YouTube™ | Coinage | 21 | A bird that carries your lists | Bird whose wing is list lines | Nothing; listbird.com taken |
| 14 | Listwing for YouTube™ | Coinage | 21 | Lists on wings | A wing of list lines | Nothing; listwing.com taken |
| 15 | Playstow for YouTube™ | Coinage | 21 | Stow what's playing | Small chest with list lines | Nothing; "Play" first may recall Google Play |
| 16 | Bop Bucket for YouTube™ | Playful | 23 | Toss any bop in the bucket | Bucket with a note | Nothing; leans to music |
| 17 | Queue Crew for YouTube™ | Playful | 23 | A crew that lines up your queue | Three figures in a line | Nothing; omits "Playlist" |
| 18 | Playlist Packrat for YouTube™ | Playful | 29 | Hoards what's worth keeping, sorted | Packrat holding a card | A "PackRat" card game |

The research doc gives each finalist's short form, tone, and per-check results with domain status.

### Top three

These are recommendations; the choice is yours.

1. **Playlist Sheepdog for YouTube™.** It covers every job, herding what you watch into playlists and rounding up stray tabs into a queue. A sheepdog does only what it's told, which suits an opt-in tool. It's clean down to the word, and a collie's head is an icon with nothing of YouTube in it.
2. **Playlist Courier for YouTube™.** It's still clean, the most sober option, and covers saving, auto-add, YouTube Music and gathering equally. Drafted copy that says "Playlist Pigeon" swaps straight over.
3. **Playlist Mailroom for YouTube™.** The sorting room keeps round 1's pigeonhole idea without the taken word, and the only MAILROOM mark is for HR software. A pigeonhole grid reads well at 16 px.

### Near miss

**Playlist Starling for YouTube™** (30 chars) is clean on the stores, GitHub, USPTO and the web. Two French STARLING marks (classes 9, 38 and 41) and a Brazilian one (class 9) couldn't be read. Its sheen matches the drafted teal-to-violet palette. Read those marks before choosing it.

### What's left

- **The user picks a name.**
- **If a name from the "waiting on TMview" list appeals,** run TMview for it first.
- **Round 1's "After the user confirms" steps still apply** with the chosen name, and so does the attribution line.
- **The icon brief changes with the name** ([ticket 34](34-icon.md)).

## Answer

> **Superseded by round 2 above (2026-10-20).** This is round 1's answer, kept for the record. Its recommendation, Playlist Pigeon, now collides with PigeonPod.

**PROVISIONAL, pending the user's confirmation. The name is the user's call; everything below is a recommendation.**

**Recommended: Playlist Pigeon for YouTube™** on both stores. **Runner-up: Playlist Courier for YouTube™.**

The name says what the extension does: it carries each video to the right playlist, and pigeonholes are the classic filing slots. It keeps "Playlist", the word people search for, and the job it names covers YouTube Music too. It's 28 characters, under AMO's 50 and Chrome's 75. Neither the name nor a pigeon icon needs anything from YouTube's red, play-button look. It is the only candidate with no collision on any store, on GitHub, in either trademark register or on the web. The runner-up is equally clean and uses the same idea in a more sober tone, for a user who finds a bird too playful.

The AMO listing takes the same name. The slug `youtube-playlist-tools` and the gecko ID stay unchanged. The attribution line is: "YouTube and YouTube Music are trademarks of Google LLC. Use of these trademarks is subject to Google Permissions."

### How the names were checked

All checks ran on 2026-10-19. Store searches are fuzzy, and a register search isn't legal clearance.

- **Chrome Web Store:** results scraped from `chromewebstore.google.com/search/<name>`.
- **AMO:** the `api/v5/addons/search` API.
- **Edge Add-ons:** the store's own `addons/v4/getfilteredorderedsearch` API.
- **GitHub:** `gh search repos`.
- **US marks:** USPTO's `tmsearch` backend.
- **Other registers:** TMview (EU, national offices, CN, CA, JP and more).
- **Elsewhere:** a web search, and DNS for the `.com` and `.app` domains.

About 60 names were screened in total. Rules that shaped the list:
- Google's trademark list has "YouTube™ video community", "YouTube Shorts™" and "Google Keep™".
- TMview shows "YOUTUBE MUSIC" registered to Google LLC in CN and CA.
- brand.youtube asks that "Tuber" not appear in official names.
- YouTube's API branding rules ban "YT" and "You-Tube" derivatives in names.
- So no candidate uses Tube, Tuber, YT or Keep.

### Shortlist

| Name | Stores (CWS · AMO · Edge) | GitHub | Marks (USPTO · TMview) and web | Verdict |
|---|---|---|---|---|
| **Playlist Pigeon for YouTube™** | No listing with the phrase on any store. Listings called just "Pigeon" are wallpapers, a forum-insights tool and "PigeonHole" (a Gmail account switcher); none is about video or music | No repo | No mark on either register. About 120 live US marks contain PIGEON (e.g. DIGITAL PIGEON, MESSENGER PIGEON); these are compounds that coexist. No product found on the web. playlistpigeon.com and .app have no DNS | **Recommended** |
| **Playlist Courier for YouTube™** | None on any store | No repo | No mark on either register. "Courier" alone is a busy software word (the Courier notification API, the Courier typeface). Nothing on the web. The domain has no DNS | **Runner-up** |
| Playlist Pilot for YouTube™ | None on any store, but "-pilot" names crowd all three stores as AI assistants (Copilot Sidebar, aiPilot, Webpilot, "Video Pilot") | About 15 `PlaylistPilot` repos, mostly AI playlist generators | No mark | Reads as an AI playlist generator, which misleads for a no-AI tool |
| Playlist Kit for YouTube™ | None on any store; "Tube Flash Kit - YouTube Toolkit" is nearby on Chrome | `suno-playlist-kit` only | No compound mark; KIT is registered by Kit Inc. playlistkit.com is a live music-playlist product | Same-field collision, and it sounds like an SDK |
| Playlist Butler for YouTube™ | None on any store | One empty repo | No compound mark; dozens of "X BUTLER" US marks. Music-space neighbours: SongButler (which also works with YouTube), TuneButler, Butler Music | Crowded in music, and dated |
| Listmark for YouTube™ | None on any store | A few tiny repos | LISTMARK is a live US filing by Listmark LLC (class 35, online marketplace) | Trademark hazard, and the name says nothing about video or music |
| Playlist Tools for YouTube™ (keeps continuity) | Chrome: "YouTube Playlist Tools" (another developer), "YT Playlist Tools — Reverse, Shuffle & Reorder" (also on AMO, 264 users), "playlist.tools - YouTube Playlist Manager", and "Playlist Tools for Spotify", which uses the very same "… for X" pattern | Several `playlist-tools` repos | No mark | Complies with the rules, but is confusable with four live listings |

**Dropped while screening, because the name is taken or too close:**
- **Taken on the stores:** Stow, Shelve, Tuck, Crate, Stash, Cue, Quicksave, Listwise, Setlist, Docket, Hopper, Lineup, Cubby and Pigeonhole.
- **Close to existing YouTube listings:**
  - "Playlist Wrangler: Manager for YouTube" is on all three stores.
  - "YT Playlist Plus" is on Chrome and Edge.
  - Playlist Sorter has 4+ YouTube listings.
  - "YouTube Playlist Helper" is on AMO.
  - Playlist Shelf would sit next to TubeShelf and Tubekeep.
- **Other hazards:**
  - Playlist Keeper: a GitHub desktop app that rescues YouTube playlists, plus nearness to Google Keep™.
  - Playwise: PLAYWISE is a live US mark for online games.

### Design tree, answered

1. **Rename at all?** Yes, on both stores.
   - Chrome forces it.
   - Google's general rule against putting its marks in product names applies on AMO too, and a takedown there would be a surprise outage.
   - The AMO listing's equity is small: 66 average daily users, 2 ratings, and no uploaded icon (it shows AMO's default).
   - A ground-up 2.0 that adds YouTube Music is the natural moment.
2. **Form?** "<Name> for YouTube™", exactly the pattern Chrome's branding page prescribes. YouTube Music stays out of the name: a second mark doubles the exposure and the length, and YouTube Music is part of YouTube. The summary and description name it.
3. **Keep "Playlist" as the first word?** Yes.
   - It's the search term.
   - It names the core job, on both YouTube and YouTube Music.
   - It keeps a thread to "YouTube Playlist Tools".
   - The second word does the distinguishing.
4. **Which second word?** Pigeon. It's the only one of about 60 names that is clean on every check. It fits the job (filing and delivering), and a simple, small bird suits a light, opt-in tool. It also gives an icon with no YouTube cue.
   - Courier, the runner-up, carries the same idea but is less memorable, and its natural icon (a parcel) reads as a shipping app.
   - Pilot fails on its AI connotation.
5. **Where the name appears:**
   - Manifest `name`: "Playlist Pigeon for YouTube™", one string for both builds in `wxt.config.ts`.
   - `short_name`: "Pigeon" (Chrome recommends 12 characters or fewer).
   - The popup and settings header say just "Playlist Pigeon". No ™ is needed where YouTube isn't named.
   - Suggested manifest `description` (121 of Chrome's 132 characters): "Files the YouTube videos you watch into your own playlists, and puts YouTube Music's queue, save and like one click away."
6. **AMO: keep the old name or match?** Match.
   - **Name:** set the 2.0 manifest name, and also edit the listing name in the Developer Hub, so the listing changes whether or not AMO takes the name from the manifest.
   - **Slug:** `youtube-playlist-tools` stays for URL continuity and the existing reviews. It's a URL, not the name.
   - **Gecko ID:** `{cc70cd21-2cc6-444b-bd89-496909346091}` stays, so updates keep flowing.
   - **Transition:**
     - Through 2.x, the AMO summary or description says "(formerly YouTube Playlist Tools)".
     - The 2.0 release notes state the rename.
     - The one-time note for 1.4.5 upgraders ([ticket 19](19-upgrade-and-rollout.md)) should mention the new name next to "no Google credentials needed anymore".
7. **Attribution line:** "YouTube and YouTube Music are trademarks of Google LLC. Use of these trademarks is subject to Google Permissions."
   - It follows Google's own sentence, in the plural for two marks.
   - It goes last in both store descriptions, in the settings page's About section, and in the README, together with ticket 03's "Not affiliated with or endorsed by YouTube or Google."
   - If any listing text writes "YouTube Shorts" (for auto-add on Shorts), add it to the line, because it's a listed mark of its own; otherwise write "Shorts".
8. **GitHub repo and domain:**
   - `yt-playlist-tools` can stay: a repo name isn't a product name. Renaming it to `playlist-pigeon` later is optional, and GitHub redirects the old URLs.
   - Chrome's required privacy-policy page can live on GitHub Pages. playlistpigeon.com and .app look unregistered if a domain is ever wanted.

### Icon and store-image brief

Avoid YouTube's identity:
- **Colours:** brand.youtube lists YouTube Red `#FF0033`, Almost Black `#212121` and White. Avoid red or red-orange as the main colour, and avoid that three-colour combination.
- **Shapes:**
  - no rounded-rectangle "screen" shape;
  - no play triangle (▶) anywhere in the mark;
  - no red circle-with-ring, which is YouTube Music's icon;
  - no YouTube logo or wordmark;
  - no YouTube Sans as display type.
- **Style:** the brand page also forbids recoloured, outlined, shadowed or skewed versions of YouTube's icon, so don't adapt it in any form.

The icon:
- **Concept:** a small, round, perched pigeon in profile. Its wing is three stacked list lines, the "playlist add" glyph 1.x already uses, which reads as a pigeon carrying your list.
- **At 16 px:** reduce it to the body silhouette plus two lines.
- **Not Twitter's bird:** make it perched, rounded and grey, never a flying blue bird, which recalls Twitter's old logo.
- **Palette:** taken from the bird itself. Dove or slate grey body (around `#5E6875`) with the iridescent neck as a teal-to-violet accent (around `#14A39A` to `#7B5CD6`). Nothing red.
- **Chrome's rules:** 96×96 artwork inside 128×128 with 16 px of transparent padding and no border. It must work on light and dark backgrounds; test on Firefox's dark toolbar and Chrome's dark mode. Ship 16, 32, 48 and 128 px.

Store images:
- **Promo images:**
  - **Sizes:** Chrome's 440×280 small promo tile (required) and the optional 1400×560 marquee.
  - **Content:** brand first, so the pigeon and "Playlist Pigeon" on the extension's palette, with little text, as Chrome advises.
  - **No YouTube imagery:** no YouTube logo or red. "for YouTube™" appears only as plain text, if at all.
- **Screenshots:** 1280×800, up to 5. Reuse the same set on AMO.
  - Show the popup and settings in the extension's own design system.
  - In-page features on real YouTube and YouTube Music pages are fine, since that's the product. Crop so YouTube's logo isn't a focal point, and add captions in the extension's own type and colours.
  - Use thumbnails from videos you own or from Creative Commons videos. brand.youtube says promotional material needs the content owners' approval.

The extension's own UI:
- 1.5.0's popup and settings header uses YouTube's play-button logo as the app's mark: `src/components/YouTubeIcon.tsx`, used in `src/entrypoints/popup/App.tsx` and `src/entrypoints/options/App.tsx`.
- Its `--primary` is YouTube red, in `src/assets/tailwind.css`.
- 2.0 replaces both with the pigeon mark and palette. That's where the "don't use Google marks as your logo" rule bites hardest.
- In-page UI still follows YouTube's theme, per the map's "Inside YouTube, look like YouTube".

### After the user confirms

> **Done on 2026-10-20 with Perchling for YouTube™** (see the [Decision](#decision-2026-10-20)). The ADR is [ADR-0013](../../../docs/adr/0013-named-perchling-for-youtube.md). The runner-up step no longer applies.

Not done here, because this ticket may not touch those files:
- **Ticket:** set `Status: resolved` and add the map line.
- **Glossary:** retitle `GLOSSARY.md` from "YouTube Playlist Tools", and keep "Playlist Pigeon" out of its body; it's a product name, not a domain term.
- **ADR:** record "2.0 is named Playlist Pigeon for YouTube™ on both stores; AMO slug and gecko ID unchanged". It is:
  - hard to reverse once users learn the name;
  - surprising without context ("why not keep YouTube Playlist Tools?");
  - the result of a real trade-off.
- **Downstream tickets:** [ticket 15](15-popup-and-settings.md) carries the popup and settings branding, [ticket 19](19-upgrade-and-rollout.md) the rename note, and [ticket 20](20-write-spec.md) the listing text.
- **If the user picks the runner-up:** swap in "Playlist Courier for YouTube™" everywhere above. The brief's rules stay the same; only the concept changes, to something like a list in motion. Avoid a parcel, which reads as a shipping app.

Also from [ticket 19](19-upgrade-and-rollout.md): all drafted copy uses "Playlist Pigeon", so choosing Courier is a straight swap. Don't rename the GitHub repo while betas are installed ([ADR-0011](https://github.com/Alioun/yt-playlist-tools/blob/d49a93e9c76385e61a2e3ced964401ac81887f01/docs/adr/0011-betas-from-github-pages.md)).
