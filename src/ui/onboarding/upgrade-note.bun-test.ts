import { afterEach, expect, test } from "bun:test"
import { cleanup, render, screen } from "@testing-library/svelte"
import userEvent from "@testing-library/user-event"
import { englishFirstRunText, englishI18n } from "../../../tools/fixtures/localization/scripted"
import { isBuildId } from "../../shared/contracts/vocabulary"
import { defaultSetup } from "../../shared/model/defaults"
import type { AccountKey } from "../../shared/model/validation"
import { createScriptedBackend, type ScriptedResponders } from "../backend/scripted"
import { PageState } from "../lib/page-state.svelte"
import OnboardingPage from "./OnboardingPage.svelte"

const build = (() => {
  const value = "note-test"
  if (!isBuildId(value)) throw Error("build")
  return value
})()
afterEach(() => cleanup())
const details = {
  from: "1.4.5",
  autoAdd: { kept: 3, dropped: 0 },
  pct: { value: 50, wasUnset: true, authorised: true },
  feedback: true,
  shortcut: { raw: "Alt+W", key: { code: "KeyW", char: "w", ctrl: false, alt: true, shift: false, meta: false }, playlist: true, note: "ok" },
  credentialsDeleted: true
}

type NoteOptions = { readonly browser?: "chrome" | "firefox"; readonly records?: Record<string, unknown>; readonly respond?: ScriptedResponders; readonly found?: object; readonly opened?: string[] }

function note(sent: unknown[], options: NoteOptions = {}) {
  const scripted = createScriptedBackend({
    build,
    deadline: () => () => {},
    answers: [],
    records: {
      schema: 1,
      device: { id: "d", consent: null, syncOn: false, upgradeNote: { state: "pending", details: { ...details, ...options.found }, opened: true, seen: false, reopened: false } },
      ...options.records
    } as never,
    respond: {
      "ui.noteSeen": () => {
        sent.push("seen")
        return { kind: "noted" }
      },
      "ui.noteAgree": payload => {
        sent.push(payload.change)
        return { kind: "agreed", attempt: payload.change.attempt, applications: [] }
      },
      ...options.respond
    }
  })
  const page = {
    backend: scripted.backend,
    i18n: englishI18n(),
    platform: { browser: options.browser ?? "chrome", os: "windows" },
    private: false,
    version: "2.0.0",
    beta: false,
    open(url: string) {
      options.opened?.push(url)
    },
    openSettings(hash?: string) {
      options.opened?.push(`settings#${hash ?? ""}`)
    },
    openFirstRun() {},
    applyTheme() {},
    commands: { read: async () => ({ kind: "unavailable" }), named: async () => null }
  }
  const pageState = new PageState(page as never)
  render(OnboardingPage, { pageState, owner: {} as never, text: englishFirstRunText(), markSrc: "m" })
  return scripted
}

test("a pending note shows what carried over, paused, and asks the 1.4.5 question with starting-to-play first", async () => {
  const sent: unknown[] = []
  note(sent)
  expect(await screen.findByRole("heading", { name: "YouTube Playlist Tools is now Perchling" }, { timeout: 5000 })).toBeTruthy()
  expect(screen.getByRole("link", { name: "Remove 1.x's access from your Google account ↗" }).closest("p")).toHaveTextContent(
    "If you made a Google Cloud project just for 1.x, you can delete that too."
  )
  expect(screen.getByText("Adds to the 3 playlists you chose in 1.x.")).toBeTruthy()
  expect(screen.getByText("Alt+W saves the video you're watching, or pointing at, to the playlist you chose in 1.x.")).toBeTruthy()
  expect((screen.getByRole("radio", { name: "As soon as a video starts playing, like 1.4.5 did" }) as HTMLInputElement).checked).toBe(true)
  expect(sent).toEqual(["seen"])
})

test("Agree turns on the kept features with the question's answer, then shows the outcome in place", async () => {
  const sent: unknown[] = []
  note(sent)
  await userEvent.click(await screen.findByRole("radio", { name: "Once half of it is watched, as 1.4.5 showed" }, { timeout: 5000 }))
  await userEvent.click(screen.getByRole("button", { name: "Agree and turn on 2 features" }))
  expect(await screen.findByText(/You're all set\./, {}, { timeout: 5000 })).toBeTruthy()
  expect(sent[1]).toEqual({ displayedVersion: 2, attempt: 1, selected: ["auto-add", "shortcuts"], syncOn: false, percentage: "half" })
})

test("a percentage set in 1.x asks no question, and a Ctrl key that never fired is explained", async () => {
  const sent: unknown[] = []
  const key = { code: "KeyS", char: "s", ctrl: true, alt: false, shift: true, meta: false }
  note(sent, { found: { pct: { value: 75, wasUnset: false, authorised: true }, shortcut: { raw: "Control+Shift+S", key, playlist: true, note: "ctrl-never-fired" } } })
  expect(await screen.findByText("Adds a video once you've watched 75 % of it.", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.queryByRole("radio")).toBeNull()
  expect(screen.getByText("Ctrl+Shift+S never worked in 1.4.5 because of a bug. It works now.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Agree and turn on 2 features" }))
  expect(await screen.findByText(/You're all set\./, {}, { timeout: 5000 })).toBeTruthy()
  expect(sent[1]).toMatchObject({ selected: ["auto-add", "shortcuts"], percentage: "keep" })
})

test("a 1.x key that 2.0 can't use is named, and its shortcut stays off", async () => {
  const sent: unknown[] = []
  note(sent, { found: { shortcut: { raw: "Control+Alt+K", key: null, playlist: true, note: "unconvertible" } } })
  expect(await screen.findByText(/Control\+Alt\+K.*can't be used in 2\.0/, {}, { timeout: 5000 })).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Agree and turn on 1 feature" }))
  expect(await screen.findByText(/You're all set\./, {}, { timeout: 5000 })).toBeTruthy()
  expect(sent[1]).toMatchObject({ selected: ["auto-add"] })
})

test("New in 2.0 ends with Settings sync, named for this browser, and a ticked sync row counts toward Agree and reaches the note's Agree (REL-CON-04)", async () => {
  const sent: unknown[] = []
  note(sent, { browser: "firefox" })
  const sync = await screen.findByRole("checkbox", { name: /Settings sync/ }, { timeout: 5000 })
  const list = screen.getByRole("heading", { name: "New in 2.0" }).closest("section")
  expect(list?.contains(sync)).toBe(true)
  expect(list?.lastElementChild?.contains(sync), "Settings sync is the list's last row").toBe(true)
  expect(screen.getByText("Brings your settings to your other browsers through Firefox's own sync.")).toBeTruthy()
  expect(sync).toHaveAttribute("aria-checked", "false")
  await userEvent.click(sync)
  await userEvent.click(screen.getByRole("button", { name: "Agree and turn on 3 features" }))
  expect(await screen.findByText(/You're all set\./, {}, { timeout: 5000 })).toBeTruthy()
  expect(sent[1]).toEqual({ displayedVersion: 2, attempt: 1, selected: ["auto-add", "shortcuts"], syncOn: true, percentage: "immediate" })
})

test("an earlier version's choices waiting for review put a Review in Settings link on the note, before and after Agree (UI-ONB-11)", async () => {
  const opened: string[] = []
  note([], { records: { interimConversion: { v: 1 } }, opened })
  expect(await screen.findByText("Some choices from an earlier version wait for your review.", {}, { timeout: 5000 })).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Review in Settings" }))
  expect(opened).toEqual(["settings#privacy"])
  await userEvent.click(screen.getByRole("button", { name: "Agree and turn on 2 features" }))
  expect(await screen.findByText(/You're all set\./, {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.getByText("Some choices from an earlier version wait for your review.")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Review in Settings" })).toBeTruthy()
})

test("with nothing waiting for review the note has no Review in Settings link", async () => {
  note([])
  expect(await screen.findByRole("heading", { name: "New in 2.0" }, { timeout: 5000 })).toBeTruthy()
  expect(screen.queryByText("Some choices from an earlier version wait for your review.")).toBeNull()
  expect(screen.queryByRole("button", { name: "Review in Settings" })).toBeNull()
})

const acct = "AAAAAAAAAAAAAAAA"
const stamp = (data: object) => ({ v: 1, gen: "note", at: 1, by: "d", data })
const signedIn = { kind: "account", source: "active", tabId: 4, signedIn: true, acct: acct as AccountKey } as const
const agreedDevice = { id: "d", consent: { v: 2, at: 2 }, syncOn: false, upgradeNote: { state: "done", details, opened: true, seen: true, reopened: false } }
// The account's setup and playlist cache, as claiming leaves them, so the note can name the claimed titles.
const claimedRecords = {
  [`doc:setup:${acct}`]: stamp({ ...defaultSetup(), label: { name: "Alex Morgan", handle: "@alexmorgan" }, autoAdd: [{ pl: "PLideas", takes: "videos" }] }),
  [`cache:${acct}`]: {
    listAt: 1,
    playlists: [
      { id: "PLideas", title: "Ideas to return to", count: 3 },
      { id: "PLtrips", title: "Road trips", count: 9 }
    ],
    order: {},
    created: [],
    labelAt: null
  }
}

async function agreeThen(sent: unknown[], options: NoteOptions & { readonly after?: Record<string, unknown> }) {
  const scripted = note(sent, { ...options, respond: { "ui.accountInView": () => signedIn, ...options.respond } })
  await userEvent.click(await screen.findByRole("button", { name: "Agree and turn on 2 features" }, { timeout: 5000 }))
  expect(await screen.findByText(/You're all set\./, {}, { timeout: 5000 })).toBeTruthy()
  if (options.after) scripted.replace(options.after as never)
  return scripted
}

test("after Agree the note names the playlists the claim set up, says what was left out, and marks the claim result seen (REL-CON-10, ACC-32)", async () => {
  const sent: unknown[] = []
  await agreeThen(sent, {
    records: claimedRecords,
    respond: { "ui.claimSeen": payload => (sent.push({ claimSeen: payload.acct }), { kind: "noted" }) },
    after: {
      device: { ...agreedDevice, claimNotice: { acct, dropped: 2, claim: { autoAddAdded: 1, filtersAdded: 0, shortcut: { kind: "filled", shortcut: "orig01" }, playlists: ["PLideas", "PLtrips"] } } },
      unclaimed: null
    }
  })
  expect(
    await screen.findByText(
      "Your auto-add playlists and shortcut from 1.x are now set up for Alex Morgan: Ideas to return to, Road trips. Perchling left out 2 of them, because they weren't on this account.",
      {},
      { timeout: 5000 }
    )
  ).toBeTruthy()
  expect(sent).toContainEqual({ claimSeen: acct })
  expect(screen.queryByRole("button", { name: "Switch account" })).toBeNull()
})

test("a claim that skipped the deleted 1.x shortcut says it checked the choices and why the shortcut is out, and names no titles (REL-MIG-37)", async () => {
  await agreeThen([], {
    records: claimedRecords,
    respond: { "ui.claimSeen": () => ({ kind: "noted" }) },
    after: {
      device: { ...agreedDevice, claimNotice: { acct, dropped: 0, claim: { autoAddAdded: 1, filtersAdded: 0, shortcut: { kind: "skipped", reason: "deleted-original" }, playlists: ["PLideas"] } } }
    }
  })
  expect(await screen.findByText("Perchling checked your choices from 1.x for Alex Morgan. Your 1.x shortcut was deleted, so Perchling left it out.", {}, { timeout: 5000 })).toBeTruthy()
})

test("a claim that kept the account's own shortcut target says so (REL-MIG-37)", async () => {
  await agreeThen([], {
    records: claimedRecords,
    respond: { "ui.claimSeen": () => ({ kind: "noted" }) },
    after: {
      device: { ...agreedDevice, claimNotice: { acct, dropped: 0, claim: { autoAddAdded: 1, filtersAdded: 0, shortcut: { kind: "skipped", reason: "target-filled" }, playlists: ["PLideas"] } } }
    }
  })
  expect(
    await screen.findByText(
      "Perchling checked your choices from 1.x for Alex Morgan. Your shortcut already saved to another playlist on this account, so Perchling kept that one.",
      {},
      { timeout: 5000 }
    )
  ).toBeTruthy()
})

test("a claim notice from before the note named playlists still says the choices are set up, without titles", async () => {
  await agreeThen([], {
    records: claimedRecords,
    respond: { "ui.claimSeen": () => ({ kind: "noted" }) },
    after: { device: { ...agreedDevice, claimNotice: { acct, dropped: 0, claim: { autoAddAdded: 1, filtersAdded: 0, shortcut: { kind: "not-carried" } } } } }
  })
  expect(await screen.findByText("Your auto-add playlists and shortcut from 1.x are now set up for Alex Morgan.", {}, { timeout: 5000 })).toBeTruthy()
})

test("when the signed-in account doesn't own the 1.x playlists, the note says so and offers Switch account (REL-CON-10, ACC-33)", async () => {
  const opened: string[] = []
  await agreeThen([], {
    opened,
    records: { unclaimed: { from: "1.4.5", autoAdd: ["PLideas"], shortcutPlaylist: null, filters: {}, at: 1 } }
  })
  expect(await screen.findByText("Your playlists from 1.x are waiting for the YouTube account that owns them. If that's another account, switch to it on YouTube.", {}, { timeout: 5000 })).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Switch account" }))
  expect(opened).toEqual(["https://www.youtube.com/channel_switcher"])
})

test("an account with its own setup never reads the other-account line, as the popup's banner doesn't (ACC-33)", async () => {
  await agreeThen([], { records: { ...claimedRecords, unclaimed: { from: "1.4.5", autoAdd: ["PLideas"], shortcutPlaylist: null, filters: {}, at: 1 } } })
  expect(await screen.findByText("Your features are on.", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Switch account" })).toBeNull()
})

test("after Agree the note asks a signed-out reader to sign in, and a reader with no YouTube tab to open one (ACC-34)", async () => {
  await agreeThen([], { respond: { "ui.accountInView": () => ({ kind: "account", source: "active", tabId: 4, signedIn: false, acct: null }) } })
  expect(await screen.findByText("Sign in to YouTube, and Perchling picks up your 1.x playlists.", {}, { timeout: 5000 })).toBeTruthy()
  cleanup()
  await agreeThen([], { respond: { "ui.accountInView": () => ({ kind: "none" }) } })
  expect(await screen.findByText("Open YouTube, and Perchling picks up your 1.x playlists.", {}, { timeout: 5000 })).toBeTruthy()
})
