import { readRoutes } from "../read-port"
import { accountLabelRoute, cardMenuRoute, requestRoute } from "../gateway/port"
import type { RouteTable } from "../gateway/port"

const read = (id: (typeof readRoutes)[keyof typeof readRoutes]) => ({ kind: "read" as const, id })
const edit = (job: "add" | "remove" | "addBatch" | "removeBatch") => [requestRoute("command", job), requestRoute("service", job), requestRoute("signed", job)]
// YouTube's service route stopped answering these, and each try spent half the job's time before the signed request ran.
const request = (job: "accountLabel" | "membership" | "playlists" | "ownedPlaylists" | "create") => [requestRoute("signed", job), requestRoute("service", job)]

export const wwwRoutes = {
  account: [read(readRoutes.account)],
  accountLabel: [accountLabelRoute, ...request("accountLabel")],
  membership: request("membership"),
  playlists: request("playlists"),
  ownedPlaylists: request("ownedPlaylists"),
  add: edit("add"),
  remove: edit("remove"),
  addBatch: edit("addBatch"),
  removeBatch: edit("removeBatch"),
  save: [],
  unsave: [],
  create: request("create"),
  channelOf: [read(readRoutes.channelOf), requestRoute("plain", "channelOf")],
  resolveChannel: [requestRoute("plain", "resolveChannel")],
  videoInfo: [read(readRoutes.videoInfo)],
  itemInfo: [],
  nowPlaying: [],
  castState: [],
  queueAdd: [requestRoute("command", "queueAdd")],
  queueUndo: [requestRoute("command", "queueUndo")],
  playingQueue: [requestRoute("command", "playingQueue")],
  queuePlayNext: [requestRoute("command", "queuePlayNext")],
  queueAddList: [requestRoute("command", "queueAddList")],
  openCardMenu: [cardMenuRoute],
  queueInsert: [],
  queueRemove: [],
  queueRemoveIds: [],
  queueMove: [],
  queueReinsert: [],
  like: [],
  library: [],
  navigate: []
} satisfies RouteTable
