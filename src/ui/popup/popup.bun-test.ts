import { afterEach, expect, test } from "bun:test"
import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte"
import userEvent from "@testing-library/user-event"
import catalogue from "../../public/_locales/en/messages.json"
import { englishI18n, scriptedMessages } from "../../../tools/fixtures/localization/scripted"
import { createI18n } from "../../shared/i18n"
import type { JsonObject } from "../../shared/contracts/json"
import { isBuildId } from "../../shared/contracts/vocabulary"
import type { UiStatus } from "../../shared/contracts/ui-pages"
import { createScriptedBackend, type ScriptedResponders } from "../backend/scripted"
import Popup from "./Popup.svelte"

const build = (() => {
  const value = "popup-test"
  if (!isBuildId(value)) throw Error("build")
  return value
})()
const acct = "AAAAAAAAAAAAAAAA"
afterEach(() => {
  cleanup()
  localStorage.clear()
})
const stamped = (data: object) => ({ v: 1, gen: "g", at: 1, by: "device", data }) as never
const agreed = { schema: 1, device: { id: "device", consent: { v: 2, at: 1 }, syncOn: false } }
const status = (overrides: Partial<Extract<UiStatus, { kind: "status" }>> = {}): UiStatus => ({
  kind: "status",
  paused: false,
  tab: { kind: "site", site: "www", tabId: 4, signedIn: true, acct: acct as never },
  health: [],
  ...overrides
})

function popup(records: JsonObject, respond: ScriptedResponders = {}, grants = { www: true, music: false, browserMenu: false }) {
  const opened: string[] = [],
    sent: unknown[] = []
  const scripted = createScriptedBackend({
    build,
    deadline: () => () => {},
    answers: [],
    records,
    grants,
    respond: {
      "ui.accountInView": () => ({ kind: "account", source: "active", tabId: 4, signedIn: true, acct: acct as never }),
      "ui.status": () => status(),
      "ui.recover": () => ({ kind: "ready" }),
      "ui.change": payload => {
        sent.push(payload.change)
        return { kind: "feature-setting", outcome: { kind: "confirmed", change: payload.change as never, status: "changed", limitedMusic: false, conflicts: 0, menuPermission: "unchanged" } }
      },
      ...respond
    }
  })
  const page = {
    backend: scripted.backend,
    i18n: englishI18n(),
    platform: { browser: "chrome", os: "windows" } as const,
    private: false,
    windowId: 1,
    open: (url: string) => {
      opened.push(url)
    },
    openSettings: (hash?: string) => {
      opened.push(`settings${hash ? `#${hash}` : ""}`)
    },
    openFirstRun: () => {
      opened.push("first-run")
    },
    applyTheme: () => {},
    version: "2.0.0",
    beta: false,
    commands: { read: async () => ({ kind: "unavailable" }) as const, named: async () => null },
    canonical: async () => createI18n(scriptedMessages(), catalogue)
  }
  render(Popup, { page: page as never, markSrc: "mark.svg" })
  return { opened, sent, scripted }
}

test("the queue update asks for review before reading YouTube or changing settings", async () => {
  let reads = 0
  const { opened, sent } = popup(
    { schema: 1, device: { id: "device", consent: { v: 1, at: 1 }, syncOn: false }, "doc:settings": stamped({ queueButton: { on: true } }) },
    {
      "ui.accountInView": () => {
        reads++
        return { kind: "none" }
      },
      "ui.status": () => {
        reads++
        return status()
      }
    }
  )
  expect(await screen.findByText(/Review privacy notice 2/)).toBeVisible()
  await userEvent.click(screen.getByRole("button", { name: "Review" }))
  expect(opened).toEqual(["first-run"])
  expect(reads).toBe(0)
  expect(sent).toEqual([])
})

test("before consent it shows the waiting banner, reads no account, and switching a feature on raises the consent sheet", async () => {
  const { opened, sent } = popup(
    { schema: 1, device: { id: "device", consent: null, syncOn: false } },
    {
      "ui.accountInView": () => {
        throw Error("read before consent")
      }
    }
  )
  expect(await screen.findByText("Waiting for your OK")).toBeTruthy()
  expect(screen.getByRole("heading", { level: 1, name: "Perchling" })).toBeTruthy()
  expect(within(screen.getByRole("main")).getByRole("switch", { name: "Queue button on thumbnails" })).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Review" }))
  expect(opened).toEqual(["first-run"])
  await userEvent.click(screen.getByRole("switch", { name: "Queue button on thumbnails" }))
  const sheet = await screen.findByRole("dialog", { name: "Before this feature can run" })
  expect(within(sheet).getByRole("button", { name: "Agree and turn on Queue button on thumbnails" })).toBeTruthy()
  expect(sent).toEqual([])
})

test("the consent sheet contains keyboard focus, closes with Escape and restores its opener", async () => {
  popup({ schema: 1, device: { id: "device", consent: null, syncOn: false } })
  const opener = await screen.findByRole("switch", { name: "Queue button on thumbnails" })
  const user = userEvent.setup()
  await user.click(opener)
  const sheet = await screen.findByRole("dialog", { name: "Before this feature can run" })
  await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true))
  within(sheet).getByRole("button", { name: "Cancel" }).focus()
  await user.tab()
  expect(sheet.contains(document.activeElement)).toBe(true)
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await waitFor(() => expect(opener).toHaveFocus())
})

test("Recent adds contains keyboard focus and restores its opener after Escape", async () => {
  popup({ ...agreed }, { "ui.recentAdds": () => ({ kind: "recent", entries: [] }) })
  const opener = await screen.findByRole("button", { name: "Recent adds" })
  const user = userEvent.setup()
  await user.click(opener)
  const sheet = await screen.findByRole("dialog", { name: "Recent adds" })
  await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true))
  await user.tab()
  expect(sheet.contains(document.activeElement)).toBe(true)
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await waitFor(() => expect(opener).toHaveFocus())
})

test("after consent the YouTube tab lists the eight rows in order, with summaries, and a switch sends its change", async () => {
  const { sent } = popup({
    ...agreed,
    "doc:settings": stamped({ autoAdd: { on: true, feedback: true, pct: 60 }, quickSave: { on: true, feedback: true } }),
    [`doc:setup:${acct}`]: stamped({
      label: { name: "Ann" },
      autoAdd: [
        { pl: "PLa", takes: "videos" },
        { pl: "PLb", takes: "both" }
      ],
      quickSave: "PLa"
    }),
    [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLa", title: "Later" }], order: {}, created: [], labelAt: null }
  })
  const list = await screen.findByRole("list", { name: "YouTube" })
  await screen.findByText("2 playlists · adds at 60 %")
  expect(
    within(list)
      .getAllByRole("switch")
      .map(row => row.getAttribute("aria-label"))
  ).toEqual([
    "Auto-add",
    "Playlist shortcuts",
    "Quick-save on thumbnails",
    "Queue button on thumbnails",
    "Watch-page button",
    "Right-click for the video menu",
    "Save from the browser's menu",
    "Gather tabs"
  ])
  // A summary is cut to one line, so its tooltip carries it whole (UI-RULE-43).
  expect(screen.getByText("One click saves to Later")).toHaveAttribute("title", "One click saves to Later")
  expect(screen.getByText("Ann")).toBeTruthy()
  await userEvent.click(screen.getByRole("switch", { name: "Watch-page button" }))
  expect(sent).toEqual([{ kind: "feature", feature: "watch-button", value: true }])
})

test("a feature on without site access is held with its reason and Give access", async () => {
  popup({ ...agreed, "doc:settings": stamped({ queueButton: { on: true, feedback: true, corner: "top-left" } }) }, {}, { www: false, music: false, browserMenu: false })
  const row = await screen.findByRole("switch", { name: "Queue button on thumbnails" })
  await screen.findAllByText("Needs site access")
  expect(row).toHaveAttribute("data-held")
  expect(screen.getAllByRole("button", { name: "Give access" }).length).toBeGreaterThan(0)
  expect(await screen.findByText("Perchling doesn't have access to YouTube.")).toBeTruthy()
})

test("Playlist shortcuts says it works on YouTube only while YouTube access is given and YouTube Music access isn't (YM-PS-2)", async () => {
  const shortcuts = stamped({ shortcuts: { on: true, feedback: true, music: true, preset: false, picker: null, list: [] } })
  const musicOnly = "Also on YouTube Music needs site access. Shortcuts work on YouTube now."
  popup({ ...agreed, "doc:settings": shortcuts }, {}, { www: true, music: false, browserMenu: false })
  expect(await screen.findByText(musicOnly)).toBeTruthy()
  cleanup()
  popup({ ...agreed, "doc:settings": shortcuts }, {}, { www: false, music: false, browserMenu: false })
  const row = await screen.findByRole("switch", { name: "Playlist shortcuts" })
  await waitFor(() => expect(row).toHaveAttribute("data-held"))
  expect(screen.queryByText(musicOnly)).toBeNull()
})

test("a feature that isn't working shows the strip with Details, and Pause asks the background", async () => {
  let paused = false
  const { opened } = popup(
    { ...agreed, "doc:settings": stamped({ autoAdd: { on: true, feedback: true } }) },
    {
      "ui.status": () => status({ paused, health: [{ feature: "auto-add", site: "www", state: "not-working", gaps: [] }] }),
      "ui.pause": payload => {
        paused = payload.paused
        return { kind: "paused", paused }
      }
    }
  )
  expect(await screen.findByText("Auto-add isn't working in this tab because YouTube changed something.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Details" }))
  expect(opened).toEqual(["settings#diagnostics"])
  await userEvent.click(screen.getByRole("button", { name: "Pause" }))
  expect(await screen.findByRole("button", { name: "Resume" })).toBeTruthy()
  expect(screen.getByText("Paused until you resume it or restart the browser")).toBeTruthy()
})

test("the YouTube Music tab is its own part, with the section switch", async () => {
  popup({ ...agreed })
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  expect(await screen.findByRole("switch", { name: "On YouTube Music" })).toHaveAttribute("aria-checked", "true")
  expect(screen.getByText("Your features below run on music.youtube.com")).toBeTruthy()
  expect(screen.getByRole("switch", { name: "Playlist shortcuts here too" })).toBeDisabled()
})

test("Playing now shows the song from the tab it read and saves it there, as that tab's account, with Quick actions off", async () => {
  const saves: unknown[] = []
  popup(
    {
      ...agreed,
      "doc:settings": stamped({ musicActions: { on: false, feedback: true } }),
      [`doc:setup:${acct}`]: stamped({ musicSave: "PLm" }),
      [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLm", title: "Mix" }], order: {}, created: [], labelAt: null }
    },
    {
      "ui.playingNow": () => ({ kind: "song", tabId: 9, acct: acct as never, song: { videoId: "aaaaaaaaaaa" as never, title: "Song", artist: "Band", pos: 1, len: 100 } }),
      "ui.add": payload => {
        saves.push(payload)
        return { kind: "added", text: "Saved to Mix." }
      }
    },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  await userEvent.click(await screen.findByRole("button", { name: "Save Song to Mix" }, { timeout: 5000 }))
  expect(await screen.findByText("Saved to Mix.")).toBeTruthy()
  expect(saves).toEqual([{ tabId: 9, acct, request: { site: "music", video: "aaaaaaaaaaa", title: "Song", via: "quick-save", opener: "playing-now" } }])
}, 20_000)

test("Recent adds names what made each add, Playing now and keys from any tab included", async () => {
  const entry = (feature: string, title: string) => ({
    at: Date.now() - 60_000,
    source: { kind: "feature", feature },
    gather: false,
    playlists: [{ id: "PLm", title: "Mix" }],
    videos: [{ id: "aaaaaaaaaaa", title }]
  })
  popup({ ...agreed }, { "ui.recentAdds": () => ({ kind: "recent", entries: [entry("playing-now", "Song"), entry("any-tab-keys", "Talk")] as never }) })
  await userEvent.click(await screen.findByRole("button", { name: "Recent adds" }))
  const sheet = await screen.findByRole("dialog", { name: "Recent adds" })
  expect(await within(sheet).findByText(/^Playing now/)).toBeTruthy()
  expect(within(sheet).getByText(/^Keys from any tab/)).toBeTruthy()
}, 20_000)

const gatherOn = {
  ...agreed,
  "doc:settings": stamped({ gather: { on: true, feedback: true, to: "playlist", order: "newest", close: true } }),
  [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" }, gather: "PLa" }),
  [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLa", title: "Later" }], order: {}, created: [], labelAt: null }
}
const line = (text: string, action: unknown = null, tone = "confirmation") => ({ kind: "line", line: { text, tone, action } }) as never

test("Gather answers in its row with Undo, and Undo answers there too", async () => {
  const calls: string[] = []
  popup(gatherOn, {
    "ui.gathers": () => {
      calls.push("gathers")
      return { kind: "gathers", running: false, line: null }
    },
    "ui.gather": () => {
      calls.push("gather")
      return line("Saved 3 videos to Later and closed their tabs.", { kind: "undo", id: "g1" })
    },
    "ui.gatherUndo": payload => {
      calls.push(`undo ${payload.id}`)
      return line("Removed 3 videos from Later and reopened their tabs.")
    }
  })
  await userEvent.click(await screen.findByRole("button", { name: "Gather" }))
  expect(await screen.findByText("Saved 3 videos to Later and closed their tabs.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Undo" }))
  expect(await screen.findByText("Removed 3 videos from Later and reopened their tabs.")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  expect(calls).toEqual(["gathers", "gather", "undo g1"])
})

test("Enter gathers while nothing in the popup has focus, and keeps its own meaning on a focused control", async () => {
  let gathers = 0
  popup(gatherOn, {
    "ui.gathers": () => ({ kind: "gathers", running: false, line: { text: "Last gather: 2 videos into Later, 5 minutes ago", tone: "muted", action: { kind: "undo", id: "g0" } } }),
    "ui.gather": () => {
      gathers++
      return line("Gathered 4 videos into YouTube's player.")
    }
  })
  expect(await screen.findByText("Last gather: 2 videos into Later, 5 minutes ago")).toBeTruthy()
  screen.getByRole("switch", { name: "Gather tabs" }).focus()
  await userEvent.keyboard("{Enter}")
  expect(gathers).toBe(0)
  ;(document.activeElement as HTMLElement | null)?.blur()
  await userEvent.keyboard("{Enter}")
  expect(await screen.findByText("Gathered 4 videos into YouTube's player.")).toBeTruthy()
  expect(gathers).toBe(1)
})

test("a gather's progress and result pushed for this window show in the row, and only its result counts as shown", async () => {
  const { scripted } = popup(gatherOn, { "ui.gathers": () => ({ kind: "gathers", running: false, line: null }) })
  await screen.findByRole("button", { name: "Gather" })
  expect(scripted.pushGather({ windowId: 1, running: true, line: { text: "Checking 12 of 40…", tone: "muted", action: null } })).toBeUndefined()
  expect(await screen.findByText("Checking 12 of 40…")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Gather" })).toHaveAttribute("aria-disabled", "true")
  expect(scripted.pushGather({ windowId: 1, running: false, line: { text: "Saved 40 videos to Later.", tone: "confirmation", action: { kind: "undo", id: "g2" } } })).toEqual({ shown: true })
  expect(await screen.findByText("Saved 40 videos to Later.")).toBeTruthy()
  expect(scripted.pushGather({ windowId: 7, running: false, line: { text: "Elsewhere", tone: "confirmation", action: null } })).toBeUndefined()
})

test("a failure shows its own action, and a gather with no gather playlist opens the chooser, then gathers once one is picked", async () => {
  let gathers = 0
  const { opened } = popup(
    { ...gatherOn, [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" } }) },
    {
      "ui.gathers": () => ({ kind: "gathers", running: false, line: null }),
      "ui.gather": () => (++gathers === 1 ? line("Choose a gather playlist for Ann first.", { kind: "choose" }, "muted") : line("Saved 2 videos to Later.")),
      "ui.playlists": payload =>
        payload.action === "open"
          ? { kind: "open", operation: payload.operation, cached: { rows: [{ id: "PLa" as never, title: "Later" }], at: Date.now() }, freshness: "fresh", refresh: null }
          : { kind: "released", operation: payload.operation },
      "ui.change": payload => ({ kind: "destination", outcome: { kind: "confirmed", playlist: (payload.change as unknown as { playlist: never }).playlist } })
    }
  )
  await userEvent.click(await screen.findByRole("button", { name: "Gather" }))
  expect(await screen.findByText("Choose a gather playlist for Ann first.")).toBeTruthy()
  expect(await screen.findByRole("button", { name: "Gather playlist: No playlist chosen" }, { timeout: 5000 })).toHaveAttribute("aria-expanded", "true")
  expect(opened).toEqual([])
  // happy-dom leaves the floating picker unpositioned, so its rows count as hidden to role queries.
  const row = await waitFor(
    () => {
      const found = document.querySelector<HTMLElement>('[data-picker-row="PLa"]')
      if (!found) throw Error("no row")
      return found
    },
    { timeout: 5000 }
  )
  await userEvent.click(row)
  expect(await screen.findByText("Saved 2 videos to Later.")).toBeTruthy()
  expect(gathers).toBe(2)
}, 20_000)

test("the claim result shows once with what Perchling left out, and OK dismisses it for the account it named (ACC-32)", async () => {
  const seen: unknown[] = []
  popup(
    {
      ...agreed,
      device: { ...agreed.device, claimNotice: { acct, dropped: 2, claim: { autoAddAdded: 1, filtersAdded: 0, shortcut: { kind: "filled", shortcut: "orig01" } } } },
      [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" } })
    },
    {
      "ui.claimSeen": payload => {
        seen.push(payload)
        return { kind: "noted" }
      }
    }
  )
  expect(await screen.findByText("Perchling set up your 1.x auto-add playlists and shortcut for Ann.", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.getByText("Perchling left out 2 of them, because they weren't on this account.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "OK" }))
  expect(seen).toEqual([{ acct }])
})

test("a claim that skipped the shortcut names that on its own and claims nothing about it (REL-MIG-37)", async () => {
  popup({
    ...agreed,
    device: { ...agreed.device, claimNotice: { acct, dropped: 0, claim: { autoAddAdded: 1, filtersAdded: 0, shortcut: { kind: "skipped", reason: "deleted-original" } } } },
    [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" } })
  })
  expect(await screen.findByText("Perchling checked your choices from 1.x for Ann.", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.getByText("Your 1.x shortcut was deleted, so Perchling left it out.")).toBeTruthy()
})

test("the unclaimed 1.x setup offers Switch account and Discard, which deletes it (ACC-33)", async () => {
  let discarded = 0
  const { opened } = popup(
    { ...agreed, unclaimed: { from: "1.4.5", at: 1, autoAdd: [], shortcutPlaylist: null, filters: {} } },
    {
      "ui.discardUnclaimed": () => {
        discarded++
        return { kind: "discarded" }
      }
    }
  )
  expect(await screen.findByText("Your playlists from 1.x are waiting for their YouTube account.", {}, { timeout: 5000 })).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Switch account" }))
  expect(opened).toEqual(["https://www.youtube.com/channel_switcher"])
  await userEvent.click(screen.getByRole("button", { name: "Discard" }))
  expect(discarded).toBe(1)
})

test("with two setups the header's account is a menu of which setup to show, which changes only what the popup shows (UI-POP-07)", async () => {
  const bea = "BBBBBBBBBBBBBBBB"
  const { opened } = popup({
    ...agreed,
    "doc:settings": stamped({ autoAdd: { on: true, feedback: true, pct: 50 } }),
    [`doc:setup:${acct}`]: stamped({ label: { name: "Ann", handle: "@ann" }, autoAdd: [{ pl: "PLa", takes: "videos" }] }),
    [`doc:setup:${bea}`]: stamped({
      label: { name: "Bea" },
      autoAdd: [
        { pl: "PLb", takes: "videos" },
        { pl: "PLc", takes: "videos" }
      ]
    })
  })
  const button = await screen.findByRole("button", { name: "Show the setup for" }, { timeout: 5000 })
  expect(await screen.findByText("1 playlist · adds at 50 %")).toBeTruthy()
  await userEvent.click(button)
  const menu = await screen.findByRole("menu", { name: "Show the setup for" }, { timeout: 5000 })
  expect(
    within(menu)
      .getAllByRole("menuitemradio")
      .map(item => [item.textContent?.trim(), item.getAttribute("aria-checked")])
  ).toEqual([
    ["Ann@ann", "true"],
    ["Bea", "false"]
  ])
  expect(within(menu).getByText("This only changes what you see here. YouTube stays on the account you're signed in as.")).toBeTruthy()
  expect(within(menu).queryByRole("menuitem", { name: "Sign in" })).toBeNull()
  await userEvent.click(within(menu).getByRole("menuitemradio", { name: /Bea/ }))
  expect(screen.queryByRole("menu")).toBeNull()
  expect(await screen.findByText("2 playlists · adds at 50 %")).toBeTruthy()
  expect(within(screen.getByRole("button", { name: "Show the setup for" })).getByText("Bea")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Show the setup for" }))
  await userEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Manage account setups" }))
  expect(opened).toEqual(["settings#accounts"])
})

test("with one setup the header's account is a label, not a menu", async () => {
  popup({ ...agreed, [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" } }) })
  expect(await screen.findByText("Ann", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Show the setup for" })).toBeNull()
})

test("the header's account gives its name and @handle in full as a tooltip, since the header can cut them (UI-POP-06, UI-RULE-43)", async () => {
  popup({ ...agreed, [`doc:setup:${acct}`]: stamped({ label: { name: "Alex Doe", handle: "@alexdoe" } }) })
  const name = await screen.findByText("Alex Doe", {}, { timeout: 5000 })
  expect(screen.getByTitle("Alex Doe @alexdoe").contains(name)).toBe(true)
  expect(screen.getByTitle("Alex Doe @alexdoe").contains(screen.getByText("@alexdoe"))).toBe(true)
})

test("an account with no @handle has its name alone as the header's tooltip", async () => {
  popup({ ...agreed, [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" } }) })
  const name = await screen.findByText("Ann", {}, { timeout: 5000 })
  expect(screen.getByTitle("Ann").contains(name)).toBe(true)
})

test("an account with no setup is named in the header from its tab, with a placeholder while that is read (ACC-17, ACC-08)", async () => {
  let answer: (value: unknown) => void = () => {}
  const asked: unknown[] = []
  popup(agreed, {
    "ui.accountLabel": payload => {
      asked.push(payload)
      return new Promise(resolve => {
        answer = resolve
      }) as never
    }
  })
  expect(await screen.findByLabelText("Reading the account in this tab", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.queryByText("Unnamed account")).toBeNull()
  await waitFor(() => expect(asked).toHaveLength(1))
  answer({ kind: "label", acct, label: { name: "Alex Doe", handle: "@alexdoe", avatar: "https://yt3.ggpht.com/a.jpg" } })
  expect(await screen.findByText("Alex Doe", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.getByText("@alexdoe")).toBeTruthy()
  expect(screen.queryByText("Unnamed account")).toBeNull()
})

test("the header keeps a name read from the tab across status changes, and asks again only of another tab (ACC-17, UI-SET-17)", async () => {
  let asked = 0,
    statuses = 0,
    tabId = 4
  let answer: (value: unknown) => void = () => {}
  const { scripted } = popup(agreed, {
    "ui.accountInView": () => ({ kind: "account", source: "active", tabId, signedIn: true, acct: acct as never }),
    "ui.status": () => {
      statuses++
      return status()
    },
    "ui.accountLabel": () => {
      asked++
      return asked === 1
        ? ({ kind: "label", acct, label: { name: "Alex Doe", handle: "@alexdoe" } } as never)
        : (new Promise(resolve => {
            answer = resolve
          }) as never)
    }
  })
  expect(await screen.findByText("Alex Doe", {}, { timeout: 5000 })).toBeTruthy()
  const before = statuses
  scripted.replace({ breakage: {} }, "session")
  await waitFor(() => expect(statuses).toBeGreaterThan(before))
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(asked).toBe(1)
  expect(screen.getByText("Alex Doe")).toBeTruthy()
  // Another tab now serves the same account.
  tabId = 5
  scripted.replace({ breakage: { x: 1 } }, "session")
  await waitFor(() => expect(asked).toBe(2))
  expect(screen.getByText("Alex Doe")).toBeTruthy()
  expect(screen.queryByLabelText("Reading the account in this tab")).toBeNull()
  answer({ kind: "label", acct, label: { name: "Alex D. Doe", handle: "@alexdoe" } })
  expect(await screen.findByText("Alex D. Doe", {}, { timeout: 5000 })).toBeTruthy()
})

test("a tab that couldn't name the account is asked once, and a status change keeps the header as it is (ACC-17)", async () => {
  let asked = 0,
    statuses = 0
  const { scripted } = popup(agreed, {
    "ui.status": () => {
      statuses++
      return status()
    },
    "ui.accountLabel": () => {
      asked++
      return asked === 1 ? { kind: "none" } : (new Promise(() => {}) as never)
    }
  })
  expect(await screen.findByText("Unnamed account", {}, { timeout: 5000 })).toBeTruthy()
  const before = statuses
  // A breakage signal or a tab opening somewhere writes storage.session.
  scripted.replace({ breakage: {} }, "session")
  await waitFor(() => expect(statuses).toBeGreaterThan(before))
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(screen.getByText("Unnamed account")).toBeTruthy()
  expect(screen.queryByLabelText("Reading the account in this tab")).toBeNull()
  expect(asked).toBe(1)
})

test("an account whose setup has a label isn't read live", async () => {
  const asked: unknown[] = []
  popup(
    { ...agreed, [`doc:setup:${acct}`]: stamped({ label: { name: "Ann" }, autoAdd: [{ pl: "PLa", takes: "videos" }] }) },
    {
      "ui.accountLabel": payload => {
        asked.push(payload)
        return { kind: "none" }
      }
    }
  )
  expect(await screen.findByText("Ann", {}, { timeout: 5000 })).toBeTruthy()
  expect(asked).toEqual([])
})

const thisVideo = (video: Record<string, unknown> = {}) =>
  ({
    kind: "video",
    tabId: 4,
    acct,
    video: {
      video: "aaaaaaaaaaa",
      title: "First video",
      state: { kind: "counting", goal: 50, watched: 30 },
      watched: 30,
      playlists: [
        { pl: "PLa", pct: 50, outcome: "waiting" },
        { pl: "PLb", pct: 90, outcome: "waiting" }
      ],
      channel: { id: "UCaaaaaaaaaaaaaaaaaaaaaa", title: "Band", handle: "@band" },
      ...video
    }
  }) as never
const videoSetup = (filters: Record<string, unknown> = {}) => ({
  ...agreed,
  "doc:settings": stamped({ autoAdd: { on: true, feedback: true, pct: 50 } }),
  [`doc:setup:${acct}`]: stamped({
    label: { name: "Ann" },
    autoAdd: [
      { pl: "PLa", takes: "videos" },
      { pl: "PLb", takes: "both", pct: 90 }
    ]
  }),
  [`cache:${acct}`]: {
    listAt: 1,
    playlists: [
      { id: "PLa", title: "Music" },
      { id: "PLb", title: "Talks" }
    ],
    order: {},
    created: [],
    labelAt: null
  },
  ...filters
})

test("This video shows the tab's video, its status line and a watched meter with a tick per goal (UI-POP-12, UI-POP-13)", async () => {
  popup(videoSetup(), { "ui.thisTab": () => thisVideo() })
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  expect(await within(card).findByText("First video")).toBeTruthy()
  expect(within(card).getByText("Auto-adds at 50 % · 30 % watched")).toBeTruthy()
  const meter = within(card).getByRole("meter", { name: "30 % watched" })
  expect(meter).toHaveAttribute("aria-valuenow", "30")
  expect([...meter.querySelectorAll("[data-goal]")].map(tick => [tick.getAttribute("data-goal"), tick.getAttribute("data-reached")])).toEqual([
    ["50", "false"],
    ["90", "false"]
  ])
})

test("This video's details list each playlist's outcome, and Don't auto-add skips the video for the tab's account (UI-POP-14)", async () => {
  const skips: unknown[] = []
  popup(videoSetup(), {
    "ui.thisTab": () =>
      thisVideo({
        state: { kind: "partly", added: ["PLa"], pending: ["PLb"], goal: 90 },
        watched: 60,
        playlists: [
          { pl: "PLa", pct: 50, outcome: "added" },
          { pl: "PLb", pct: 90, outcome: "waiting" }
        ]
      }),
    "ui.skip": payload => {
      skips.push(payload)
      return { kind: "skipped" }
    }
  })
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  expect(await within(card).findByText("Added to Music · Talks at 90 %")).toBeTruthy()
  await userEvent.click(within(card).getByRole("button", { name: "Details" }))
  const details = card.querySelector("[data-this-video-details]") as HTMLElement
  expect([...details.querySelectorAll("li")].map(row => row.textContent)).toEqual(["MusicAuto-added", "TalksAt 90 %"])
  await userEvent.click(within(card).getByRole("button", { name: "Don't auto-add this video" }))
  expect(skips).toEqual([{ tabId: 4, acct, video: "aaaaaaaaaaa", skip: true }])
})

test("a skipped video reads Not auto-adding this video with Undo, which unskips it (UI-POP-12, R23)", async () => {
  const skips: unknown[] = []
  popup(videoSetup(), {
    "ui.thisTab": () => thisVideo({ state: { kind: "skipped" }, playlists: [{ pl: "PLa", pct: 50, outcome: "skipped" }] }),
    "ui.skip": payload => {
      skips.push(payload)
      return { kind: "unskipped" }
    }
  })
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  expect(await within(card).findByText("Not auto-adding this video")).toBeTruthy()
  await userEvent.click(within(card).getByRole("button", { name: "Undo" }))
  expect(skips).toEqual([{ tabId: 4, acct, video: "aaaaaaaaaaa", skip: false }])
})

test("this channel's controls list it in a playlist's filter, and ask before clearing kept channels of the other mode (YT-CF-15)", async () => {
  const changes: unknown[] = []
  popup(
    videoSetup({
      [`doc:filter:${acct}:PLb`]: {
        ...(stamped({
          mode: "deny",
          on: false,
          channels: [
            ["UCbbbbbbbbbbbbbbbbbbbbbb", "Talk"],
            ["UCcccccccccccccccccccccc", "Chat"]
          ]
        }) as object),
        gen: "gen-b"
      }
    }),
    {
      "ui.thisTab": () => thisVideo(),
      "ui.filterChannel": payload => {
        changes.push(payload.change)
        return { kind: "confirmed" }
      }
    }
  )
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  await userEvent.click(await within(card).findByRole("button", { name: "Details" }))
  expect(within(card).getByText("Channel filters · Band")).toBeTruthy()
  const music = card.querySelector("[data-channel-row=PLa]") as HTMLElement
  await userEvent.click(within(music).getByRole("button", { name: "Deny" }))
  const talks = card.querySelector("[data-channel-row=PLb]") as HTMLElement
  await userEvent.click(within(talks).getByRole("button", { name: "Allow only" }))
  const ask = within(card).getByRole("alertdialog")
  expect(within(ask).getByText("Turn on Allow only for Talks? This clears its 2 denied channels.")).toBeTruthy()
  await userEvent.click(within(ask).getByRole("button", { name: "Switch" }))
  expect(changes).toEqual([
    { acct, playlist: "PLa", channel: ["UCaaaaaaaaaaaaaaaaaaaaaa", "Band", "@band"], action: "list", mode: "deny", clearListed: false, expectedGeneration: null },
    { acct, playlist: "PLb", channel: ["UCaaaaaaaaaaaaaaaaaaaaaa", "Band", "@band"], action: "list", mode: "allow", clearListed: true, expectedGeneration: "gen-b" }
  ])
})

test("when the tab can't read the channel, this channel's controls stay disabled under Channel unknown (YT-CF-15)", async () => {
  const changes: unknown[] = []
  popup(videoSetup(), {
    "ui.thisTab": () => thisVideo({ channel: null }),
    "ui.filterChannel": payload => {
      changes.push(payload.change)
      return { kind: "confirmed" }
    }
  })
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  await userEvent.click(await within(card).findByRole("button", { name: "Details" }))
  expect(within(card).getByText("Channel unknown")).toBeTruthy()
  for (const pl of ["PLa", "PLb"]) {
    const row = card.querySelector(`[data-channel-row=${pl}]`) as HTMLElement
    expect(within(row).getByRole("button", { name: "Allow only" })).toBeDisabled()
    expect(within(row).getByRole("button", { name: "Deny" })).toBeDisabled()
  }
  expect(changes).toEqual([])
})

test("this channel's controls are disabled under Looking up channel… while the channel is read, and stay disabled under Channel unknown when it can't be (YT-CF-15)", async () => {
  const asks: unknown[] = []
  const { scripted } = popup(videoSetup(), {
    "ui.thisTab": payload => {
      asks.push(payload.channel)
      return thisVideo({ channel: null })
    }
  })
  // The channel read waits until the test lets it answer, as a slow lookup in the tab would.
  let release = () => {}
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  const call = scripted.backend.call
  scripted.backend.call = (async (kind: string, payload: { readonly channel?: false }) => {
    if (kind === "ui.thisTab" && payload.channel !== false) await held
    return call(kind as never, payload as never)
  }) as typeof call
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  await userEvent.click(await within(card).findByRole("button", { name: "Details" }))
  expect(within(card).getByText("Looking up channel…")).toBeTruthy()
  const music = card.querySelector("[data-channel-row=PLa]") as HTMLElement
  expect(within(music).getByRole("button", { name: "Allow only" })).toBeDisabled()
  expect(within(music).getByRole("button", { name: "Deny" })).toBeDisabled()
  release()
  expect(await within(card).findByText("Channel unknown")).toBeTruthy()
  expect(within(music).getByRole("button", { name: "Allow only" })).toBeDisabled()
  expect(within(music).getByRole("button", { name: "Deny" })).toBeDisabled()
  expect(asks).toEqual([false, undefined])
})

test("Playing now's save offers Undo in its line, which takes the song back in the same tab as the same account (YM-POP-3)", async () => {
  const undos: unknown[] = []
  popup(
    { ...agreed, [`doc:setup:${acct}`]: stamped({ musicSave: "PLm" }), [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLm", title: "Mix" }], order: {}, created: [], labelAt: null } },
    {
      "ui.playingNow": () => ({ kind: "song", tabId: 9, acct: acct as never, song: { videoId: "aaaaaaaaaaa" as never, title: "Song", artist: "Band", pos: 1, len: 100 } }),
      "ui.add": () => ({ kind: "added", text: "Saved to Mix.", undo: { kind: "add", id: "u1" } }),
      "ui.addUndo": payload => {
        undos.push(payload)
        return { kind: "undone" }
      }
    },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  await userEvent.click(await screen.findByRole("button", { name: "Save Song to Mix" }, { timeout: 5000 }))
  expect(await screen.findByText("Saved to Mix.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Undo" }))
  expect(undos).toEqual([{ tabId: 9, acct, handle: { kind: "add", id: "u1" } }])
  await waitFor(() => expect(screen.queryByText("Saved to Mix.")).toBeNull())
}, 20_000)

const sheetList: ScriptedResponders = {
  "ui.playlists": payload =>
    payload.action === "open"
      ? {
          kind: "open",
          operation: payload.operation,
          cached: {
            rows: [
              { id: "PLa" as never, title: "Music" },
              { id: "PLb" as never, title: "Talks" }
            ],
            at: Date.now()
          },
          freshness: "fresh",
          refresh: null
        }
      : { kind: "released", operation: payload.operation }
}

test("This video's Save to… opens the picker sheet, whose ticks save in the tab's own account and read its membership there (UI-POP-14, UI-PICK-02)", async () => {
  const adds: unknown[] = [],
    reads: unknown[] = []
  popup(videoSetup(), {
    ...sheetList,
    "ui.thisTab": () => thisVideo(),
    "ui.membership": payload => {
      reads.push(payload)
      return {
        kind: "read",
        rows: [
          { id: "PLa" as never, title: "Music", contains: true },
          { id: "PLb" as never, title: "Talks", contains: false }
        ]
      }
    },
    "ui.add": payload => {
      adds.push(payload)
      return { kind: "added", text: "Saved", undo: { kind: "add", id: "s1" } }
    }
  })
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  await userEvent.click(await within(card).findByRole("button", { name: "Details" }))
  await userEvent.click(within(card).getByRole("button", { name: "Save to…" }))
  const sheet = await screen.findByRole("dialog", {}, { timeout: 5000 })
  expect(await within(sheet).findByRole("checkbox", { name: "Music" }, { timeout: 5000 })).toHaveAttribute("aria-checked", "true")
  await userEvent.click(within(sheet).getByRole("checkbox", { name: "Talks" }))
  await waitFor(() => expect(adds).toEqual([{ tabId: 4, acct, request: { site: "www", video: "aaaaaaaaaaa", opener: "popup", title: "First video", via: "picker", playlist: "PLb" } }]))
  expect(reads).toEqual([{ tabId: 4, acct, site: "www", video: "aaaaaaaaaaa" }])
}, 20_000)

test("Save sheet wraps backward Tab and restores its keyboard opener after Escape", async () => {
  popup(videoSetup(), { ...sheetList, "ui.thisTab": () => thisVideo(), "ui.membership": () => ({ kind: "unreadable" }) })
  const user = userEvent.setup()
  const card = await screen.findByRole("region", { name: "This video" }, { timeout: 5000 })
  await user.click(await within(card).findByRole("button", { name: "Details" }))
  const opener = within(card).getByRole("button", { name: "Save to…" })
  opener.focus()
  await user.keyboard("{Enter}")
  const sheet = await screen.findByRole("dialog", {}, { timeout: 5000 })
  const close = await within(sheet).findByRole("button", { name: "Close playlist picker" })
  close.focus()
  await user.tab({ shift: true })
  expect(sheet.contains(document.activeElement)).toBe(true)
  expect(close).not.toHaveFocus()
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await waitFor(() => expect(opener).toHaveFocus())
})

test("Music feature refusals explain why the switch stayed on", async () => {
  popup(
    { ...agreed, "doc:settings": stamped({ musicActions: { on: true, feedback: true } }) },
    {
      "ui.change": () => ({ kind: "feature-setting", outcome: { kind: "refused", reason: "sync-full" } })
    },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  const control = await screen.findByRole("switch", { name: "Quick actions" })
  await userEvent.click(control)
  expect(control).toHaveAttribute("aria-checked", "true")
  expect(await screen.findByText("Synced settings are full, so this wasn't saved.")).toHaveAttribute("role", "status")
})

test("Playing now opens a one-off sheet for an uncertain destination and waits for a row", async () => {
  const adds: unknown[] = []
  popup(
    { ...agreed, [`doc:setup:${acct}`]: stamped({ musicSave: "PLa" }), [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLa", title: "Music" }], order: {}, created: [], labelAt: null } },
    {
      ...sheetList,
      "ui.playingNow": () => ({ kind: "song", tabId: 9, acct: acct as never, song: { videoId: "bbbbbbbbbbb" as never, title: "Song", artist: "Band", pos: 1, len: 100 } }),
      "ui.membership": () => ({ kind: "read", rows: [{ id: "PLb" as never, title: "Talks", contains: false }] }),
      "ui.add": payload => {
        adds.push(payload)
        return adds.length === 1 ? { kind: "choose", once: true } : { kind: "added", text: "Saved" }
      }
    },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  await userEvent.click(await screen.findByRole("button", { name: "Save Song to Music" }))
  const sheet = await screen.findByRole("dialog")
  expect(within(sheet).getByText(/Couldn't verify the destination/)).toBeTruthy()
  expect(adds).toHaveLength(1)
  await userEvent.click(await within(sheet).findByRole("checkbox", { name: "Talks" }))
  await waitFor(() => expect(adds[1]).toMatchObject({ tabId: 9, acct, request: { via: "picker", video: "bbbbbbbbbbb", playlist: "PLb" } }))
})

test("Playing now's ▾ opens the picker sheet for the playing song, in its own tab (YM-POP-4)", async () => {
  const adds: unknown[] = []
  popup(
    { ...agreed, [`doc:setup:${acct}`]: stamped({ musicSave: "PLa" }), [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLa", title: "Music" }], order: {}, created: [], labelAt: null } },
    {
      ...sheetList,
      "ui.playingNow": () => ({ kind: "song", tabId: 9, acct: acct as never, song: { videoId: "bbbbbbbbbbb" as never, title: "Song", artist: "Band", pos: 1, len: 100 } }),
      "ui.membership": () => ({
        kind: "read",
        rows: [
          { id: "PLa" as never, title: "Music", contains: false },
          { id: "PLb" as never, title: "Talks", contains: false }
        ]
      }),
      "ui.add": payload => {
        adds.push(payload)
        return { kind: "added", text: "Saved", undo: { kind: "add", id: "s2" } }
      }
    },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  await userEvent.click(await screen.findByRole("button", { name: "Save to playlist…" }, { timeout: 5000 }))
  const sheet = await screen.findByRole("dialog", {}, { timeout: 5000 })
  await userEvent.click(await within(sheet).findByRole("checkbox", { name: "Talks" }, { timeout: 5000 }))
  await waitFor(() => expect(adds).toEqual([{ tabId: 9, acct, request: { site: "music", video: "bbbbbbbbbbb", opener: "playing-now", title: "Song", via: "picker", playlist: "PLb" } }]))
}, 20_000)

test("Playing now's sheet asks a YouTube tab for the check marks Music's rows lack, and says when none is open (YM-PICK-6)", async () => {
  const reads: unknown[] = []
  popup(
    { ...agreed, [`doc:setup:${acct}`]: stamped({ musicSave: "PLa" }), [`cache:${acct}`]: { listAt: 1, playlists: [{ id: "PLa", title: "Music" }], order: {}, created: [], labelAt: null } },
    {
      ...sheetList,
      "ui.playingNow": () => ({ kind: "song", tabId: 9, acct: acct as never, song: { videoId: "bbbbbbbbbbb" as never, title: "Song", artist: "Band", pos: 1, len: 100 } }),
      "ui.membership": payload => {
        reads.push(payload)
        if (payload.youtube) return { kind: "no-youtube-tab" }
        return {
          kind: "read",
          rows: [
            { id: "PLa" as never, title: "Music", contains: null },
            { id: "PLb" as never, title: "Talks", contains: null }
          ]
        }
      }
    },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  await userEvent.click(await screen.findByRole("button", { name: "Save to playlist…" }, { timeout: 5000 }))
  const sheet = await screen.findByRole("dialog", {}, { timeout: 5000 })
  expect(await within(sheet).findByText("To see where this song already is, open YouTube in another tab.", {}, { timeout: 5000 })).toBeTruthy()
  expect(within(sheet).getByRole("checkbox", { name: "Talks" })).toHaveAccessibleDescription(/Couldn't check this playlist/)
  const read = { tabId: 9, acct, site: "music", video: "bbbbbbbbbbb" }
  expect(reads).toEqual([read, { ...read, youtube: { need: ["PLa", "PLb"] } }])
}, 20_000)

test("a reset another browser sent shows once, until OK (UI-POP-10 row 2, DATA-40)", async () => {
  const reset = { ...agreed, sync: { joined: "r1", pushed: {}, status: "ok", editedSinceOff: false, resetReceived: { v: 1, id: "r1", created: 1, reset: true } } }
  popup(reset)
  expect(await screen.findByText("Reset from another browser", {}, { timeout: 5000 })).toBeTruthy()
  expect(screen.getByText("Your synced settings were deleted in another browser, so Perchling was reset here.")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "OK" }))
  await waitFor(() => expect(screen.queryByText("Reset from another browser")).toBeNull())
  cleanup()
  popup(reset)
  await screen.findByRole("list", { name: "YouTube" }, { timeout: 5000 })
  expect(screen.queryByText("Reset from another browser")).toBeNull()
})

test("the Music popup skips queue recovery and a link menu without permission", async () => {
  const calls: string[] = []
  popup(
    { ...agreed, "doc:settings": stamped({ queueButton: { on: true, links: true } }) },
    {
      "ui.status": () => status({ tab: { kind: "site", site: "music", tabId: 4, signedIn: true, acct: acct as never } }),
      "ui.playingQueue": () => {
        calls.push("link")
        return null
      },
      "ui.queueRecovery": () => {
        calls.push("recovery")
        return null
      }
    },
    { www: true, music: true, browserMenu: false }
  )
  await screen.findByRole("tab", { name: "YouTube Music", selected: true })
  expect(calls).toEqual([])
})

test("the source popup chooses a paused queue and offers the confirmed entry's Undo", async () => {
  const actions: unknown[] = []
  popup(
    { ...agreed, "doc:settings": stamped({ queueButton: { on: true, links: true } }) },
    {
      "ui.playingQueue": ({ answer }) => {
        actions.push(answer?.action)
        if (!answer) return { token: "source", result: { kind: "choose", silent: false, choices: [{ title: "Video one", playing: false, windowId: 2, tab: 4 }] } }
        if (answer.action === 0) return { token: "source", result: { kind: "added", undo: true } }
        return null
      }
    },
    { www: true, music: false, browserMenu: true }
  )
  await userEvent.click(await screen.findByRole("button", { name: /Video one.*Paused.*Window 2, tab 4/ }))
  await userEvent.click(await screen.findByRole("button", { name: "Undo" }))
  expect(actions).toEqual([undefined, 0, "undo"])
})

test("saved queues show the duplicate occurrence and explain what happens when the queue is missing", async () => {
  const ref = crypto.randomUUID()
  let forgotten = false
  let reads = 0
  const { opened } = popup(agreed, {
    "ui.queueRecovery": request => {
      if (request.action === "read") reads++
      if (request.action === "forget" && request.ref === ref && request.revision === 1) forgotten = true
      return {
        enabled: true,
        signedOut: false,
        verified: true,
        saveRef: ref,
        status: request.action === "check" ? "unsupported" : "ready",
        rows: forgotten ? [] : [{ ref, revision: 1, saved: 12345, copy: { order: ["queueVideoA", "queueVideoB", "queueVideoA"] as never, current: { index: 2, seconds: 30.125 } }, stale: false }]
      }
    }
  })
  await userEvent.click(await screen.findByText("Saved queues"))
  expect(await screen.findByText("Entry 3 at 0:30")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Save this queue" })).toBeTruthy()
  expect(screen.getAllByText("queueVideoA")).toHaveLength(2)
  await userEvent.click(screen.getByRole("button", { name: "Check paused queue" }))
  expect(await screen.findByText(/It won't open a new tab or rebuild a missing queue/)).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: /Forget the queue saved/ }))
  await waitFor(() => expect(screen.queryByText("queueVideoB")).toBeNull())
  expect(forgotten).toBe(true)
  expect(reads).toBe(1)
  expect(opened).toEqual([])
})

test("only an explicit check can compare an older complete queue after a missed edit", async () => {
  const ref = crypto.randomUUID()
  const calls: unknown[] = []
  const { opened } = popup(agreed, {
    "ui.queueRecovery": request => {
      calls.push(request)
      return {
        enabled: true,
        signedOut: false,
        verified: true,
        saveRef: null,
        status: request.action === "check-older" ? "restored" : "ready",
        rows: [{ ref, revision: 2, saved: 12345, copy: { order: ["queueVideoA"] as never, current: { index: 0, seconds: 30 } }, stale: true }]
      }
    }
  })
  await userEvent.click(await screen.findByText("Saved queues"))
  expect(await screen.findByText(/Some changes are missing/)).toBeTruthy()
  expect(calls).toHaveLength(1)
  await userEvent.click(screen.getByRole("button", { name: "Check against older copy" }))
  expect(await screen.findByText(/The paused queue matches/)).toBeTruthy()
  expect(calls[1]).toMatchObject({ action: "check-older", ref, revision: 2 })
  expect(opened).toEqual([])
})

test("the popup hides the saved order if the active account changes during a save", async () => {
  const ref = crypto.randomUUID()
  const { opened } = popup(agreed, {
    "ui.queueRecovery": request =>
      request.action === "read"
        ? {
            enabled: true,
            signedOut: false,
            verified: true,
            saveRef: ref,
            status: "ready",
            rows: [{ ref, revision: 1, saved: 12345, copy: { order: ["queueVideoA"] as never, current: { index: 0, seconds: 30 } }, stale: false }]
          }
        : null
  })
  await userEvent.click(await screen.findByText("Saved queues"))
  expect(screen.getByText("queueVideoA")).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Save this queue" }))
  expect(await screen.findByText(/Could not verify this queue/)).toBeTruthy()
  expect(screen.queryByText("queueVideoA")).toBeNull()
  expect(opened).toEqual([])
})

test("a silent tab gets Retry before the warning and Reload requires an explicit click", async () => {
  const calls: string[] = []
  popup(agreed, {
    "ui.recover": payload => {
      calls.push(payload.action)
      return payload.action === "reload" ? { kind: "ready" } : { kind: "unverified", tabId: 4, site: "www", step: "connection" }
    }
  })
  expect(await screen.findByText("Perchling couldn't verify this tab.", {}, { timeout: 2000 })).toBeTruthy()
  expect(calls).toEqual(["check", "check"])
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
  await userEvent.click(screen.getByRole("button", { name: "Retry" }))
  expect(await screen.findByText(/interrupt playback/)).toBeTruthy()
  expect(calls).toEqual(["check", "check", "retry"])
  await userEvent.click(screen.getByRole("button", { name: "Reload" }))
  expect(calls.at(-1)).toBe("reload")
})

test("a stalled service gives reopen and reporting instructions without a reload offer", async () => {
  for (const message of [/Close and reopen the popup/, /GitHub Issues/]) {
    popup(agreed, {
      "ui.recover": () => {
        throw Error("offline")
      }
    })
    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
    cleanup()
  }
})

test("cancelling the reload warning leaves the tab alone", async () => {
  const calls: string[] = []
  popup(agreed, {
    "ui.recover": payload => {
      calls.push(payload.action)
      return { kind: "unverified", tabId: 4, site: "music", step: "files" }
    }
  })
  await userEvent.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 2500 }))
  await userEvent.click(await screen.findByRole("button", { name: "Cancel" }))
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
  expect(calls).toEqual(["check", "check", "retry"])
})

test("the open Music popup names lost queue moves and clears the line when they recover", async () => {
  let failed = true
  const { scripted } = popup(
    { ...agreed, "doc:settings": stamped({ musicActions: { on: true, feedback: true } }) },
    { "ui.status": () => status({ health: failed ? [{ site: "music", feature: "music-actions", state: "partly-working", gaps: [], operation: "move", queueActions: ["next"] }] : [] }) },
    { www: true, music: true, browserMenu: false }
  )
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube Music" }))
  const message = "Partly working. Play next cannot move songs already in the queue."
  expect(await screen.findByText(message)).toBeTruthy()
  failed = false
  scripted.replace({ breakage: {} }, "session")
  await waitFor(() => expect(screen.queryByText(message)).toBeNull())
})

test("an answered unavailable check gets one delayed check and stays unverified until ready", async () => {
  const calls: string[] = []
  popup(agreed, {
    "ui.recover": payload => {
      calls.push(payload.action)
      return calls.length < 4 ? { kind: "unavailable", reason: "operation" } : { kind: "ready" }
    }
  })
  await screen.findByText("Perchling couldn't verify this tab.", {}, { timeout: 2500 })
  expect(calls).toEqual(["check", "check"])
  await userEvent.click(screen.getByRole("button", { name: "Retry" }))
  expect(calls).toHaveLength(3)
  expect(screen.queryByText(/Close and reopen the popup/)).toBeNull()
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
  await userEvent.click(screen.getByRole("button", { name: "Retry" }))
  await waitFor(() => expect(screen.queryByText("Perchling couldn't verify this tab.")).toBeNull())
  expect(calls).toHaveLength(4)
})

test("an unavailable retry preserves the selected tab without offering reload", async () => {
  const calls: unknown[] = []
  popup(agreed, {
    "ui.recover": payload => {
      calls.push(payload)
      return payload.action === "retry" ? { kind: "unavailable", reason: "owner" } : { kind: "unverified", tabId: 7, site: "music", step: "connection" }
    }
  })
  await userEvent.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 2500 }))
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull()
  await userEvent.click(screen.getByRole("button", { name: "Retry" }))
  expect(calls.at(-1)).toMatchObject({ action: "retry", tabId: 7, site: "music" })
})
