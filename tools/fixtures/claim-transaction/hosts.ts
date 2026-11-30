import type { ClaimHost } from "../../../src/background/store/local-claim-writer"

/** A claim host that never vouches for an account, so a claim that reaches it answers `unavailable/authority` and reads nothing else. */
export const noAuthorityHost: ClaimHost = Object.freeze({
  authority: { read: async () => ({ kind: "unavailable" }) as const },
  session: { takeLookup: async () => false },
  ownership: { lookup: async () => ({ kind: "unavailable" }) as const }
})
