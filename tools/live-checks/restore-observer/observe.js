window.playbackEvents = []
for (const name of ["play", "playing", "pause", "ended"]) {
  window.addEventListener(name, () => window.playbackEvents.push(name), true)
}
document.addEventListener(
  "yt-navigate-finish",
  event => {
    window.lastNavigation = event.detail
  },
  true
)
