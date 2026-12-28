import type { Page } from "playwright"
import { playerWall } from "./outcome"

/**
 * What a step can't work without once YouTube refuses to play the video at this address: the playing video itself (`true`),
 * or the part of the page with this selector, which YouTube then leaves out.
 */
export type NeedsVideo = true | string

/** Why YouTube's refusal of this video explains a miss, if it does. A part that shows anyway is no victim of the refusal. */
export async function refusal(page: Page, needs: NeedsVideo): Promise<string | undefined> {
  // The page keeps both players once it has made them, so only the one for this address counts.
  const player = new URL(page.url()).pathname.startsWith("/shorts/") ? "#shorts-player" : "#movie_player"
  const playabilityStatus = await page.evaluate(player => {
    const { status, reason } =
      (document.querySelector(player) as (Element & { getPlayerResponse?(): { playabilityStatus?: { status?: string; reason?: string } } | null }) | null)?.getPlayerResponse?.()?.playabilityStatus ??
      {}
    return { status, reason }
  }, player)
  const why = playerWall({ playabilityStatus })
  return why && (needs === true || !(await page.locator(needs).filter({ visible: true }).count())) ? why : undefined
}
