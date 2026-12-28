import { key, wait } from "./bench.mjs"
import { use } from "./music-page.mjs"

/** YouTube as a user finds it: two playlist shortcuts, the picker key and the button under the video. */
export const cardKeys = "shortcuts"
export const watchButton = "watch-button"
export const first = { kind: "shortcut", shortcut: "save00" }
export const second = { kind: "shortcut", shortcut: "save01" }
const keys = { one: key("KeyS"), two: key("KeyD"), picker: key("KeyP") }
export const playing = "syntheticV0"
export const address = video => `https://www.youtube.com/watch?v=${video}`

/** What YouTube's Perchling settings hold when only the named keys are assigned. */
export function settings({ pressed = ["one", "two", "picker"], button = true } = {}) {
  const list = [
    { id: "save00", key: keys.one },
    { id: "save01", key: keys.two }
  ].filter((_, index) => pressed.includes(["one", "two"][index]))
  return {
    shortcuts: { preset: true, music: true, picker: pressed.includes("picker") ? keys.picker : null, list: list.map(row => ({ ...row, label: "", watchLaterOnEveryAccount: false })) },
    watchButton: { on: button }
  }
}
export async function settled(page) {
  await page.waitForFunction(() => window.fixture?.queue)
  // Perchling looks at a page once it has settled, 3 to 3.5 seconds in.
  await wait(4500)
}
export async function visit(bench, video = playing, where) {
  const page = await bench.open(address(video), where)
  await settled(page)
  const user = use(bench, page, { site: "www", own: keys })
  const button = page.locator("pp-watch-button button")
  return Object.assign(user, {
    button,
    async play(next) {
      await page.goto(address(next))
      await settled(page)
    },
    /** Opens the button's menu and presses the one-click save in it, its first way to save. It names its playlist, which `playlist` can require. */
    async saveOnce(playlist = ".+") {
      await user.point()
      await button.click()
      await page
        .locator("pp-watch-menu")
        .getByRole("menuitem", { name: new RegExp(`^Save to( ${playlist}|…)$`) })
        .first()
        .click()
    }
  })
}
export async function start(bench, options = {}) {
  const chosen = settings(options)
  // Playlist shortcuts start on both sites.
  const pressed = options.pressed?.length !== 0
  await bench.setup(chosen, [...(pressed ? [cardKeys] : []), ...(chosen.watchButton.on ? [watchButton] : [])], pressed ? 4 : 2)
  return visit(bench)
}
