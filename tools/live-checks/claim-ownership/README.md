# Claim ownership capture

Claiming a 1.x setup keeps only the playlists the signed-in account owns (ACC-30, ACC-31). YouTube's Playlists page also lists collaborative playlists and playlists saved from other channels. ACC-35 says a collaborative playlist the account didn't make must not count as owned. These two scripts find the field in YouTube's responses that tells them apart.

1. In a YouTube tab signed in to an account that has a playlist it made, a collaborative playlist it didn't make and a playlist saved from another channel, open DevTools and paste `capture.js` into the console. Chrome asks you to type `allow pasting` first.
2. Answer its three prompts with one title of each kind. It downloads `perchling-ownership-capture.json`.
3. Run `bun tools/live-checks/claim-ownership/report.ts ~/Downloads/perchling-ownership-capture.json`.

## What the 2026-12-01 capture showed

An account with 56 playlists it made, 1 collaborative playlist and 7 playlists saved from other channels gave two readings that agreed on every playlist:

- On the Playlists page (`FEplaylist_aggregation`), each playlist the account made has a `deletePlaylistEndpoint` for its own ID in its menu. Collaborative and saved playlists have none. They carry the other channel's byline instead.
- The add-to-playlist list (`playlist/get_add_to_playlist`) holds only the playlists the account can add to: the 56 it made, Watch later and the collaborative one. Only the collaborative one has a `shortBylineText`, which names the channel that made it.

Perchling's `ownedPlaylists` job applies both readings (`src/page/parsers/ownership.ts`). It counts a playlist as owned only when both say so, and answers nothing when they disagree.

`specimen.json` keeps those responses' shape for tests. It has two playlists the account made, the collaborative one, two saved ones, a mix, Liked and Watch later. Every ID, title, name and handle in it is synthetic.

The capture holds the account's playlist titles and channel data, so it stays out of the repository. Delete it after the report. The report prints value classes such as `CHANNEL:account` or `NAME:account`, never a title, name or ID. The script signs its requests from the tab's cookies as Perchling's page gateway does, and no cookie value enters the file.
