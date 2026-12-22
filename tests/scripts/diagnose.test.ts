import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { diagnose } from "../../scripts/diagnose"

const report = `Perchling 1.5.0 (beta)
Browser: Firefox · Linux
Layout: schema 1
Consent: agreed
Features on: shortcuts, music-actions, music-keys, any-tab-keys
YouTube Music section: on
Site access: YouTube yes, YouTube Music yes
Settings sync: off
Signed in: yes
Status:
  shortcuts on YouTube: Working
  shortcuts on YouTube Music: Partly working (some of its buttons can't run)
  music-actions on YouTube Music: Not working
  music-keys on YouTube Music: Not working
  any-tab-keys on YouTube: Working
  any-tab-keys on YouTube Music: Working
Check now:
  YouTube: account failed, accountLabel ok, playlists ok
  YouTube Music: account ok, castState ok, nowPlaying ok
Breakage signals:
  YouTube Music unrecognised job=itemInfo route=example page=search client=1.0 ×2 shape={"title":"fictional"}
  YouTube Music unrecognised job=itemInfo page=home ×1`

test("a session signal links two failing Music features even when every Music check passed", () => {
  expect(diagnose(report.replaceAll("\n", "\r\n"))).toBe(`YouTube
  shortcuts Working, any-tab-keys Working
  account: check failed | required: shortcuts, any-tab-keys
  accountLabel: check ok
  playlists: check ok
YouTube Music
  shortcuts Partly working, music-actions Not working, music-keys Not working, any-tab-keys Working
  account: check ok
  castState: check ok
  nowPlaying: check ok
  itemInfo: not checked | session: unrecognised ×3 | required: music-actions, music-keys | optional: shortcuts | action: any-tab-keys`)
})

test("reads the internal state names and empty status in older reports", () => {
  const older = report.replaceAll(": Working", ": working").replaceAll(": Not working", ": not-working").replace(": Partly working", ": partly-working")
  expect(diagnose(older)).toBe(diagnose(report))
  const noTab = older.replace(/Status:[^]*Check now:/, "Status:\n  no open tab reported\nCheck now:")
  expect(diagnose(noTab)).toContain("itemInfo: not checked | session: unrecognised ×3")
  expect(diagnose(noTab)).not.toContain("required:")
})

test("keeps a successful check and healthy features separate from earlier signals", () => {
  const healthy = report.replaceAll("Not working", "Working").replace("account failed", "account ok")
  const summary = diagnose(healthy + "\n  YouTube timeout job=account page=watch ×1\n  YouTube anchor-missing feature=shortcuts page=home ×2")
  expect(summary).toContain("music-actions Working, music-keys Working")
  expect(summary).toContain("account: check ok | session: timeout ×1 | required: shortcuts, any-tab-keys")
  expect(summary).toContain("session: anchor-missing (shortcuts) ×2")
  expect(summary).not.toContain("failed")
})

test("only connects a job to features listed on that site", () => {
  const input = report.replace(/  shortcuts on YouTube Music:.*\n/, "")
  expect(diagnose(input)?.split("\n").at(-1)).toBe("  itemInfo: not checked | session: unrecognised ×3 | required: music-actions, music-keys | action: any-tab-keys")
})

test("handles a report without jobs, including held features and closed tabs", () => {
  const empty = `Perchling 1.5.0
Status:
  quick-save on YouTube: Can't run yet (needs site access)
  music-actions on YouTube Music: No YouTube Music tab open
Check now:
  not run
Breakage signals:
  none this session`
  expect(diagnose(empty)).toBe("YouTube\n  quick-save Can't run yet\n  Check now: not run\nYouTube Music\n  music-actions No YouTube Music tab open\n  Check now: not run")
  expect(diagnose(empty.replace(/Status:[^]*Check now:/, "Status:\n  no feature on\nCheck now:"))).toBe("No features, checks or signals.")
})

test("private text and job names inside a shape never enter the summary", () => {
  const input = report.replace("Firefox", "https://example.test/private").replace("example page=search", "private page=private").replace("fictional", "private job=save")
  expect(diagnose(input)).toBe(diagnose(report))
})

test("rejects malformed, unknown and concatenated reports without echoing stdin", () => {
  for (const input of [
    "",
    "private",
    report + "\n" + report,
    report.replace("music-actions on", "private on"),
    report.replace("music-actions on YouTube Music", "music-actions on YouTube"),
    report.replace("account failed", "private failed"),
    report.replace("unrecognised", "private"),
    report.replace("job=itemInfo", "job=private"),
    report.replace("Breakage signals:", "Signals:")
  ]) {
    expect(diagnose(input)).toBeNull()
  }
  const result = spawnSync("bun", ["scripts/diagnose.ts"], { input: "https://example.test/private", encoding: "utf8" })
  expect(result.status).toBe(1)
  expect(result.stdout).toBe("")
  expect(result.stderr).toBe("Expected one English Perchling diagnostics report on stdin.\n")
})

test("explicit check coverage distinguishes a skipped read, an unaffected tab and cleared history", () => {
  const input = report.replace("castState ok", "castState ok other-tab").replace("nowPlaying ok", "nowPlaying ok, itemInfo skipped item").replace("page=home ×1", "page=home ×1 cleared")
  const summary = diagnose(input)
  expect(summary).toContain("castState: check ok in another tab")
  expect(summary).toContain("itemInfo: skipped (needs an item) | session: unrecognised ×2, unrecognised cleared ×1")
  for (const bad of ["itemInfo skipped private", "itemInfo ok other-tab private", "itemInfo failed other-tab", "itemInfo skipped item, itemInfo ok"]) {
    expect(diagnose(input.replace("itemInfo skipped item", bad))).toBeNull()
  }
})
