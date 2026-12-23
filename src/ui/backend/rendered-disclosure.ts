import { sha256 } from "../../shared/i18n/identity"
import type { BrowserKind } from "../onboarding/features"
import type { DisclosureText } from "../onboarding/text"

export { CONSENT_VERSION as FIRST_RUN_DISCLOSURE_VERSION } from "../../shared/model/documents"
// These fixed digests derive from the frozen version 2 source, independently of this catalogue.
// A catalogue edit needs a separately approved identity and version decision.
const expected = {
  "chrome": "d6e45d8ec27ca17984e013566c301e19389bedb5f08e532033423373b21e83f1",
  "firefox": "740b3472169173e10361edd775d0ee5c8f5ca56aafe510ede89b63676be544e5"
} as const
const mark = (parts: DisclosureText["items"][number]["parts"]) => parts.map(part => (part.kind === "strong" ? `[[strong]]${part.text}[[/strong]]` : part.text)).join("")

export function matchesRenderedDisclosure(browser: BrowserKind, text: DisclosureText): boolean {
  try {
    const canonical = text.canonical(browser)
    const shown = [text.headings["first-run"], text.intro, ...text.items.map(item => mark(item.parts)), text.closing[browser], text.policyLabel, text.policyUrl]
    return (
      sha256(JSON.stringify(canonical)) === expected[browser] && sha256(JSON.stringify(shown)) === expected[browser] && text.items.length === 9 && text.items[3]?.provisional === "ticket-25-cookie"
    )
  } catch {
    return false
  }
}
