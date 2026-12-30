import { expect, test } from "bun:test"
import { songItem, songLike } from "./song"

const videoId = "aaaaaaaaaaa"
const toggle = (defaultIcon: string, defaultServiceEndpoint: object, toggledServiceEndpoint: object, isToggled?: boolean) => ({
  toggleMenuServiceItemRenderer: { defaultIcon: { iconType: defaultIcon }, defaultServiceEndpoint, toggledServiceEndpoint, ...(isToggled === undefined ? {} : { isToggled }) }
})
const token = (feedbackToken: string) => ({ feedbackEndpoint: { feedbackToken } })
const like = (status: string) => ({ likeEndpoint: { status, target: { videoId } } })
/** The menu a signed-in account got on 2026-12-27, with synthetic values. */
const queueAnswer = (saved: boolean) => ({
  queueDatas: [
    {
      content: {
        playlistPanelVideoRenderer: {
          videoId,
          title: { runs: [{ text: "Test track" }] },
          longBylineText: { runs: [{ text: "Test artist" }] },
          navigationEndpoint: { watchEndpoint: { videoId, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: "MUSIC_VIDEO_TYPE_ATV" } } } },
          menu: {
            menuRenderer: {
              items: [
                toggle("BOOKMARK_BORDER", token("save"), token("unsave"), saved),
                toggle("FAVORITE", like("LIKE"), like("INDIFFERENT")),
                { menuServiceItemRenderer: { icon: { iconType: "REMOVE" }, serviceEndpoint: { removeFromQueueEndpoint: { videoId } } } },
                toggle("KEEP", token("pin"), token("unpin"))
              ]
            }
          }
        }
      }
    }
  ]
})

test("a song read from the queue answer names its library state, although it has no place in the queue", () => {
  for (const saved of [true, false]) expect(songItem(queueAnswer(saved), videoId)?.endpoints.library?.inLibrary).toBe(saved)
  expect(songItem(queueAnswer(true), "bbbbbbbbbbb")).toBeUndefined()
  expect(songItem({}, videoId)).toBeUndefined()
})

test("a song's like comes from the next answer's one like entry", () => {
  const answer = (...states: string[]) => ({
    frameworkUpdates: { entityBatchUpdate: { mutations: [...states.map(likeStatus => ({ payload: { likeStatusEntity: { likeStatus } } })), { payload: { booleanEntity: {} } }] } }
  })
  expect(songLike(answer("DISLIKE"))).toBe("DISLIKE")
  expect(songLike(answer())).toBeUndefined()
  expect(songLike(answer("LIKE", "INDIFFERENT"))).toBeUndefined()
  expect(songLike(answer("OTHER"))).toBeUndefined()
})
