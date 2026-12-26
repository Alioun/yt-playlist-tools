"""Let Firefox find and install the 1.4.5 update by itself, then restart the browser around the upgrade note."""

import json
import sys
import tempfile
import time
import traceback
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from pathlib import Path

from open_tabs import Tabs, agree, claimed, install_legacy
from run import ID, PLAYLIST, TARGET, check_migration, profile, public_package, require, wait
from youtube import UPDATES, YouTube

CAPABILITIES = {"acceptInsecureCerts": True}
PREFS = {
    # The candidate isn't signed yet. Release Firefox ignores this preference.
    "xpinstall.signatures.required": False,
    "extensions.update.enabled": True,
    "extensions.update.autoUpdateDefault": True,
    "extensions.update.url": f"https://{UPDATES}/updates.json",
    "extensions.update.background.url": f"https://{UPDATES}/updates.json",
    "extensions.update.requireBuiltInCerts": False,
    "extensions.install.requireBuiltInCerts": False,
}
CHROME = """
    const [id, resolve] = [arguments[0], arguments[arguments.length - 1]]
    const { AddonManager, AddonManagerPrivate } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs")
    const addon = async () => AddonManager.getAddonByID(id)
    const run = async () => { %s }
    run().then(resolve, error => resolve({ error: String(error) }))
"""


class Browser:
    def __init__(self, p, youtube):
        self.p, self.youtube, self.firefox = p, youtube, p.firefox
        self.tabs = Tabs(p, youtube)

    def chrome(self, body):
        with self.firefox.using_context("chrome"):
            result = self.firefox.execute_async_script(CHROME % body, script_args=[ID])
        require(not isinstance(result, dict) or "error" not in result, f"Firefox refused: {result}")
        return result

    def state(self):
        return self.chrome("const a = await addon(); return [a.version, a.isActive]")

    def update(self, candidate):
        """Runs Firefox's background update check. It holds an update that needs the user's approval."""
        data = candidate.read_bytes()
        self.youtube.files = {f"/{candidate.name}": data, "/updates.json": json.dumps({"addons": {ID: {"updates": [{
            "version": candidate.stem, "update_link": f"https://{UPDATES}/{candidate.name}",
            "update_hash": "sha256:" + sha256(data).hexdigest(),
        }]}}}).encode()}
        self.chrome("await AddonManagerPrivate.backgroundUpdateCheck()")
        wait(lambda: self.state()[0] == candidate.stem, "Firefox didn't install the update by itself")

    def allow(self):
        """Presses Allow in Firefox's permission prompt."""
        self.chrome("""
            const { PopupNotifications } = Services.wm.getMostRecentWindow("navigator:browser")
            const deadline = Date.now() + 10_000
            while (!PopupNotifications.isPanelOpen) {
                if (Date.now() > deadline) throw new Error("no permission prompt")
                await new Promise(done => ChromeUtils.idleDispatch(done))
            }
            PopupNotifications.panel.firstElementChild.button.click()
        """)

    def restart(self):
        self.firefox.quit()
        self.firefox.start_session(CAPABILITIES)

    def notes(self):
        """Every note tab, and whether it is the one in front."""
        return self.chrome("""
            const { gBrowser } = Services.wm.getMostRecentWindow("navigator:browser")
            return gBrowser.tabs.filter(t => t.linkedBrowser.currentURI.spec.endsWith("/onboarding.html")).map(t => t.selected)
        """)

    def background_note(self, message):
        """Waits for one note tab behind the current one, and returns its handle."""
        wait(self.notes, message)
        time.sleep(1)
        require(self.notes() == [False], f"Expected one note tab in the background, got {self.notes()}")
        front = self.firefox.current_window_handle
        for handle in self.firefox.window_handles:
            self.firefox.switch_to_window(handle, focus=False)
            if self.firefox.get_url() == self.p.origin + "onboarding.html":
                break
        note = self.firefox.current_window_handle
        self.firefox.switch_to_window(front, focus=False)
        return note

    def popup(self, version):
        """Opens the popup in the current tab and returns its text and the toolbar badge."""
        self.p.open(version)
        wait(lambda: self.p.js("document.querySelector('#popup-panel') !== null"), "Popup not ready")
        time.sleep(1)
        return self.p.js("document.body.innerText"), self.p.js("browser.action.getBadgeText({})")

    def paused(self, version, notes=()):
        """Checks that Perchling waits: no script, the badge, Review and only these note tabs. Returns the saved records."""
        text, badge = self.popup(version)
        require("Waiting for your OK" in text and "Review" in text and badge == "!", f"Expected Review and the badge, got {badge!r}: {text}")
        require(not self.p.scripts(), "Content scripts before consent")
        require(self.notes() == [*notes], f"Unexpected note tabs: {self.notes()}")
        return self.p.storage()


def flags(records):
    note = records["device"]["upgradeNote"]
    return {name: note[name] for name in ("opened", "seen", "reopened")}


def no_access(b, legacy, candidate):
    """S5: YouTube access was removed before the update."""
    main = b.firefox.current_window_handle
    install_legacy(b.p, legacy)
    access = """
        const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs")
        const { extension } = WebExtensionPolicy.getByID(id)
    """
    b.chrome(access + "await ExtensionPermissions.remove(id, { permissions: [], origins: extension.allowedOrigins.patterns.map(p => p.pattern) }, extension)")
    b.update(candidate)
    note = b.background_note("No note after the update")
    b.popup(candidate.stem)
    check_migration(b.p.storage(), 5)
    allowed = "browser.permissions.contains({ origins: ['https://www.youtube.com/*'] })"
    require(not b.p.js(allowed), "The update gave YouTube access back")
    b.firefox.switch_to_window(note, focus=True)
    b.p.click("Give access to YouTube")
    b.allow()
    wait(lambda: b.p.js(allowed), "Access wasn't granted")
    wait(lambda: "Give access to YouTube" not in b.p.js("document.body.innerText"), "The note still asks for access")
    require(not b.p.scripts(), "Content scripts before Agree")
    # 1.4.5's access covered YouTube Music, so its shortcut's Agree asks for that site again.
    agree(b.p, note, b.allow)
    watch = b.tabs.open("/watch?v=synthvideo1")
    claimed(b.p, candidate, main)
    b.tabs.works(watch, None, "synthvideo1", "After access and Agree")
    print("PASS an update without YouTube access asks for it, then Agree works")


def disabled(b, legacy, candidate):
    """S6: the add-on was off while Firefox updated it, and came back in a later session."""
    install_legacy(b.p, legacy)
    b.chrome("await (await addon()).disable()")
    b.update(candidate)
    b.restart()
    require(b.state() == [candidate.stem, False], "Expected the updated add-on to stay disabled")
    require(b.notes() == [], "A disabled add-on opened its note")
    b.chrome("await (await addon()).enable()")
    b.background_note("No note after enabling")
    records = b.paused(candidate.stem, [False])
    check_migration(records, 5)
    print("PASS an update installed while disabled migrates when the add-on is enabled")


def restarts(b, legacy, candidate):
    """S7: the note was seen, then a restart before Agree and one after."""
    install_legacy(b.p, legacy)
    b.update(candidate)
    note = b.background_note("No note after the update")
    b.firefox.switch_to_window(note, focus=True)
    wait(lambda: b.p.storage()["device"]["upgradeNote"]["seen"], "The note wasn't marked seen")
    before = b.p.storage()
    check_migration(before, 5)
    b.restart()
    require(b.paused(candidate.stem) == before, "The first restart changed saved data")
    b.p.click("Review")
    note = wait(lambda: next((h for h in b.firefox.window_handles if h != b.firefox.current_window_handle), None), "Review didn't open the note")
    agree(b.p, note)
    agreed, scripts = b.p.storage(), b.p.scripts()
    b.restart()
    text, badge = b.popup(candidate.stem)
    require("Waiting for your OK" not in text and badge != "!", f"Expected no question after Agree, got {badge!r}: {text}")
    require(b.notes() == [], "The note opened after Agree")
    kept = b.p.storage()
    require(kept["device"] == agreed["device"] and kept["doc:settings"] == agreed["doc:settings"] and kept["unclaimed"] == agreed["unclaimed"],
            "The second restart changed consent, settings or 1.x playlists")
    expected = {s["id"]: s for s in scripts}
    wait(lambda: {s["id"]: s for s in b.p.scripts()} == expected, "The restart lost content scripts")
    main = b.firefox.current_window_handle
    watch = b.tabs.open("/watch?v=synthvideo1")
    claimed(b.p, candidate, main)
    b.tabs.works(watch, None, "synthvideo1", "After Agree and a restart")
    print("PASS a seen note stays closed across restarts, and Agree survives one")


def unseen(b, legacy, candidate):
    """S14: the note's tab was closed before anyone saw it."""
    install_legacy(b.p, legacy)
    b.update(candidate)
    expected = {"opened": True, "seen": False, "reopened": False}
    for start in ("update", "first restart"):
        note = b.background_note(f"No note after the {start}")
        records = b.paused(candidate.stem, [False])
        check_migration(records, 5)
        require(flags(records) == expected, f"Wrong note record after the {start}: {flags(records)}")
        front = b.firefox.current_window_handle
        b.firefox.switch_to_window(note, focus=False)
        b.firefox.close()
        b.firefox.switch_to_window(front, focus=False)
        b.restart()
        expected["reopened"] = True
    require(b.paused(candidate.stem) == records, "The second restart changed saved data")
    print("PASS an unseen note opens once more at the next browser start, and never again")


SCENARIOS = (no_access, disabled, restarts, unseen)


def rehearse(scenario, binary, legacy, archive):
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        candidate = public_package(work, legacy, archive)
        with YouTube(work, (PLAYLIST, TARGET)) as youtube, \
                profile(binary, work, proxy_port=youtube.server_port, prefs=PREFS) as p:
            scenario(Browser(p, youtube), legacy, candidate)


def main():
    binary, source, archive = sys.argv[1:]
    # The extension's own time limits are two seconds, so more browsers at once fail on a small machine.
    with ProcessPoolExecutor(2) as pool:
        runs = {s.__name__: pool.submit(rehearse, s, binary, Path(source).resolve(), Path(archive)) for s in SCENARIOS}
    failures = {name: run.exception() for name, run in runs.items() if run.exception()}
    for name, error in failures.items():
        print(f"FAIL {name}:", *traceback.format_exception(error), flush=True)
    sys.exit(bool(failures))


if __name__ == "__main__":
    main()
