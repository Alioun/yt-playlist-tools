// The synthetic account, playlists and video of tools/store/capture.mjs, with every feature on.
const acct = "AAAAAAAAAAAAAAAA"
const label = { name: "Perchling Demo", handle: "@perchling-demo" }
export const playlists = [
  { id: "PLrecipes", title: "Recipes to try", privacy: "PRIVATE", count: 12 },
  { id: "PLdone", title: "Finished", privacy: "PRIVATE", count: 36 },
  { id: "PLwork", title: "Music for work", privacy: "PRIVATE", count: 24 }
]
const list = ["Cook", "Watched", "Focus"].map((name, i) => ({
  id: "save0" + i,
  label: name,
  key: { char: String(i + 1), code: "Digit" + (i + 1), alt: true, ctrl: false, shift: false, meta: false },
  watchLaterOnEveryAccount: false
}))
const stamp = data => ({ v: 1, gen: "g", at: 1, by: "demo", data })
export const profile = {
  schema: 1,
  device: { id: "demo", consent: { v: 1, at: 1 }, syncOn: false },
  lastAccount: acct,
  ["doc:setup:" + acct]: stamp({
    label,
    targets: Object.fromEntries(list.map(({ id }, index) => [id, playlists[index].id])),
    quickSave: "PLrecipes",
    musicSave: "PLwork",
    autoAdd: [
      { pl: "PLdone", takes: "videos" },
      { pl: "PLwork", takes: "videos", pct: 90 }
    ]
  }),
  ["cache:" + acct]: { listAt: Date.now(), playlists, order: {}, created: [], labelAt: Date.now() }
}
const shortcuts = { on: true, preset: true, music: false, list }
const video = {
  video: "aaaaaaaaaaa",
  title: "Piano for a rainy afternoon",
  state: { kind: "partly", added: ["PLdone"], pending: ["PLwork"], goal: 90 },
  watched: 60,
  playlists: [
    { pl: "PLdone", pct: 50, outcome: "added" },
    { pl: "PLwork", pct: 90, outcome: "waiting" }
  ],
  channel: { id: "UCaaaaaaaaaaaaaaaaaaaaaa", title: "Window Seat", handle: null }
}
const tab = { kind: "site", site: "www", tabId: 4, signedIn: true, acct }
export const replies = {
  "ui.recover": { kind: "ready" },
  "ui.accountInView": { kind: "account", source: "active", tabId: 4, signedIn: true, acct },
  "ui.accountLabel": { kind: "label", acct, label },
  "ui.status": { kind: "status", paused: false, tab, health: [] },
  "ui.thisTab": { kind: "video", tabId: 4, acct, video },
  "ui.membership": { kind: "read", rows: playlists.map(row => ({ ...row, contains: row.id === "PLdone" })) },
  "ui.recentAdds": { kind: "recent", entries: [] }
}
profile["doc:settings"] = stamp({
  autoAdd: { on: true, pct: 50 },
  shortcuts,
  quickSave: { on: true },
  queueButton: { on: true },
  watchButton: { on: true },
  cardMenu: { on: true },
  browserMenu: { on: true },
  musicSection: true,
  musicActions: { on: true, preset: true, buttons: { next: true, queue: true, save: true, like: true } },
  musicKeys: { on: true, preset: true },
  anyTabKeys: { on: true },
  gather: { on: true, to: "playlist", auto: { count: true, unvisited: true } }
})
