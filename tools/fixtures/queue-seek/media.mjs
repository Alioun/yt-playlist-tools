import { pausedQueueSeek } from "../../../src/site/core/queue-seek"

// Forty seconds of mono PCM. Both engines decode and seek the local blob through a real video element.
function silence() {
  const data = new Uint8Array(44 + 40 * 8000).fill(128)
  const header = new DataView(data.buffer)
  const tag = (offset, text) => data.set(new TextEncoder().encode(text), offset)
  tag(0, "RIFF")
  header.setUint32(4, data.length - 8, true)
  tag(8, "WAVEfmt ")
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true) // PCM
  header.setUint16(22, 1, true) // mono
  header.setUint32(24, 8000, true)
  header.setUint32(28, 8000, true)
  header.setUint16(32, 1, true)
  header.setUint16(34, 8, true)
  tag(36, "data")
  header.setUint32(40, data.length - 44, true)
  return URL.createObjectURL(new Blob([data], { type: "audio/wav" }))
}

const scenario = location.hash.slice(1)
const video = document.querySelector("video")
const playback = []
let seeks = 0
for (const event of ["play", "playing", "pause"]) video.addEventListener(event, () => playback.push(event))
video.addEventListener("seeked", () => seeks++)
video.play = () => playback.push("play()")
video.pause = () => playback.push("pause()")
const seek = pausedQueueSeek(document)
const order = ["queueVideoA", "queueVideoB", "queueVideoA"]
const queue = {
  listId: "TLPQtest",
  videoId: order[2],
  current: "item2",
  playing: false,
  complete: true,
  vod: true,
  entries: order.map((videoId, i) => ({ videoId, setVideoId: "item" + i })),
  checkpoint: { order, current: { index: 2, seconds: 0 } }
}
const result = { grant: "test", document: "reopened", acct: null, view: { kind: "view", queue } }
video.addEventListener(
  "canplay",
  async () => {
    if (scenario === "autoplay") video.autoplay = true
    const { ticket } = seek.prepare(result)
    const request = { ticket, seconds: scenario === "unreachable" ? 40 : 30.125 }
    const inspect = async () => {
      if (scenario === "order") queue.checkpoint.order.splice(0, 2, "queueVideoB", "queueVideoA")
      if (scenario === "grant") result.grant = "replaced"
      if (scenario === "navigate") history.replaceState(null, "", "/watch?v=queueVideoB&list=TLPQtest")
      if (scenario === "changed") queue.checkpoint.current.index = 0
      if (scenario === "cancel") await seek.seek({ ticket, seconds: null })
      if (scenario === "newer") {
        const done = new Promise(resolve => video.addEventListener("seeked", resolve, { once: true }))
        video.currentTime = 9
        await done
      }
      return result
    }
    const restored = !!ticket && (await seek.seek(request, inspect))
    await seek.seek(request, async () => result)
    setTimeout(() => {
      window.mediaOutcome = { restored, time: video.currentTime, seeks, paused: video.paused, played: video.played.length, playback }
    }, 250)
  },
  { once: true }
)
video.src = silence()
