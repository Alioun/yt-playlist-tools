# Claim ownership capture

Claiming a 1.x setup keeps only the playlists the signed-in account owns (ACC-30, ACC-31). YouTube's Playlists page also lists collaborative playlists and playlists saved from other channels. ACC-35 says a collaborative playlist the account didn't make must not count as owned. These two scripts find the field in YouTube's responses that tells them apart.

1. In a YouTube tab signed in to an account that has a playlist it made, a collaborative playlist it didn't make and a playlist saved from another channel, open DevTools and paste `capture.js` into the console. Chrome asks you to type `allow pasting` first.
2. Answer its three prompts with one title of each kind. It downloads `perchling-ownership-capture.json`.
3. Run `bun tools/live-checks/claim-ownership/report.ts ~/Downloads/perchling-ownership-capture.json`.

The capture holds the account's playlist titles and channel data, so it stays out of the repository. Delete it after the report. The report prints value classes such as `CHANNEL:account` or `NAME:account`, never a title, name or ID. The script signs its requests from the tab's cookies as Perchling's page gateway does, and no cookie value enters the file.
