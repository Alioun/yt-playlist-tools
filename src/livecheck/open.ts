import { mount } from "svelte"
import LiveCheck from "./LiveCheck.svelte"
import type { RecordHalf } from "./record"
import { createLiveCheck } from "./start"
import type { CheckBrowser } from "./start"

type PageBrowser = CheckBrowser & { tabs: { create(options: { url: string }): Promise<unknown> } }

/** The toolbar button's popup closes on the first click elsewhere, so it moves itself to a tab. One tab at a time may run. */
export async function openPage(browser: PageBrowser, name: RecordHalf["browser"], win: Window): Promise<void> {
  if (win.location.search === "?popup") {
    await browser.tabs.create({ url: win.location.href.replace("?popup", "") })
    win.close()
    return
  }
  const target = win.document.querySelector("#app")
  if (!target) throw new Error("Missing page host")
  await win.navigator.locks.request("livecheck", { ifAvailable: true }, async lock => {
    if (!lock) {
      target.textContent = "The live check is already open in another tab."
      return
    }
    mount(LiveCheck, { target, props: { live: createLiveCheck(browser, name, win) } })
    await new Promise(() => {})
  })
}
