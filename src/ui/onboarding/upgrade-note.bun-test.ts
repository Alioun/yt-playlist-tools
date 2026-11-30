import { afterEach, expect, test } from "bun:test"
import { cleanup, render, screen } from "@testing-library/svelte"
import userEvent from "@testing-library/user-event"
import { englishFirstRunText, englishI18n } from "../../../tools/fixtures/localization/scripted"
import { isBuildId } from "../../shared/contracts/vocabulary"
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

type NoteOptions = { readonly browser?: "chrome" | "firefox"; readonly records?: Record<string, unknown>; readonly respond?: ScriptedResponders; readonly opened?: string[] }

function note(sent: unknown[], options: NoteOptions = {}) {
  const scripted = createScriptedBackend({
    build,
    deadline: () => () => {},
    answers: [],
    records: { schema: 1, device: { id: "d", consent: null, syncOn: false, upgradeNote: { state: "pending", details, opened: true, seen: false, reopened: false } }, ...options.records } as never,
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
  expect(sent[1]).toEqual({ displayedVersion: 1, attempt: 1, selected: ["auto-add", "shortcuts"], syncOn: false, percentage: "half" })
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
  expect(sent[1]).toEqual({ displayedVersion: 1, attempt: 1, selected: ["auto-add", "shortcuts"], syncOn: true, percentage: "immediate" })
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
