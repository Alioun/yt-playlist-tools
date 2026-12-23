import { recoveryContract, type RecoveryMessages } from "./queue-recovery"
import { queuePopup, type QueuePopupMessages } from "./queue-routing"
import { firstRunContract, type FirstRunMessages } from "./first-run"
import { playlistUiContract, type PlaylistUiMessages } from "./ui-playlists"
import type { RpcContract } from "../rpc/rpc"
import { clearAllContract, type ClearAllMessages } from "./clear-all"
import { pageContract, type PageMessages } from "./ui-pages"
import { playingNowContract, type PlayingNowMessages } from "./playing-now"
import { uiAddContract, type UiAddMessages } from "./ui-add"
import { uiGatherContract, type UiGatherMessages } from "./ui-gather"
import { thisVideoContract, type ThisVideoMessages } from "./this-video"

export type UiMessages = RecoveryMessages &
  QueuePopupMessages &
  FirstRunMessages &
  PlaylistUiMessages &
  ClearAllMessages &
  PageMessages &
  PlayingNowMessages &
  UiAddMessages &
  UiGatherMessages &
  ThisVideoMessages
export const uiContract: RpcContract<UiMessages> = {
  ...recoveryContract,
  ...queuePopup,
  ...firstRunContract,
  ...playlistUiContract,
  ...clearAllContract,
  ...pageContract,
  ...playingNowContract,
  ...uiAddContract,
  ...uiGatherContract,
  ...thisVideoContract
}
