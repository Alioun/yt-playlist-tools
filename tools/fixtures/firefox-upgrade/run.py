"""Exercise same-ID Firefox replacements in disposable profiles."""

import json
import sys
import tempfile
import time
import uuid
from contextlib import contextmanager
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

ID = "{cc70cd21-2cc6-444b-bd89-496909346091}"
DIGEST = "3d217c765e678c64fa01ce124b2e7f797912cf51820cd90c46ee0972c95b79d5"
PLAYLIST = "PLaaaaaaaaaaaaaaaa"
TARGET = "PLbbbbbbbbbbbbbbbb"
SEED = {
    "playlists": [f"https://www.youtube.com/playlist?list={PLAYLIST}", "PLhalf"],
    "addToPlaylistID": TARGET,
    "watchLaterShortcut": "Shift+S",
    "requiredWatchPercentage": "75",
    "toastEnabled": True,
    **dict.fromkeys(("clientID", "clientSecret", "accessToken", "refreshToken"), "synthetic"),
}


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def wait(read, message):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        result = read()
        if result:
            return result
        time.sleep(0.1)
    raise TimeoutError(message() if callable(message) else message)


def with_manifest(work, source, version, manifest=None):
    path = work / (version + ".xpi")
    with ZipFile(source) as original, ZipFile(path, "w") as copy:
        for name in original.namelist():
            if name.startswith("META-INF/"):
                continue
            data = original.read(name)
            if name == "manifest.json":
                data = manifest or json.dumps({**json.loads(data), "version": version}).encode()
            copy.writestr(name, data)
    return path


def next_build(work, source):
    """A later build: a higher version, and the build name that its scripts carry."""
    major, minor, patch = map(int, source.stem.split("."))
    version = f"{major}.{minor}.{patch + 1}"
    path = with_manifest(work, source, version)
    old, new = f"{source.stem}-production".encode(), f"{version}-production".encode()
    renamed = 0
    with ZipFile(path) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    with ZipFile(path, "w") as copy:
        for name, data in files.items():
            if name.endswith(".js"):
                renamed += old in data
                data = data.replace(old, new)
            copy.writestr(name, data)
    require(renamed, "Expected scripts that carry their build name")
    return path


def public_package(work, legacy, build):
    require(sha256(legacy.read_bytes()).hexdigest() == DIGEST, "Expected Mozilla's listed 1.4.5 XPI")
    with ZipFile(build) as archive:
        manifest = json.loads(archive.read("manifest.json"))
    gecko = manifest["browser_specific_settings"]["gecko"]
    require(gecko["id"] == ID and "update_url" not in gecko, "Expected the production ID and update channel")
    major, minor, patch = map(int, manifest["version"].split("."))
    require((major, minor, patch) > (1, 4, 5), "Expected a higher candidate version")
    candidate = work / (manifest["version"] + ".xpi")
    candidate.write_bytes(build.read_bytes())
    return candidate


def packages(work, legacy, build):
    candidate = public_package(work, legacy, build)
    major, minor, patch = map(int, candidate.stem.split("."))
    rollback = with_manifest(work, legacy, f"{major}.{minor}.{patch + 1}")
    repair = with_manifest(work, candidate, f"{major}.{minor}.{patch + 2}")
    return candidate, rollback, repair


class Profile:
    def __init__(self, firefox, origin, addon_id=ID):
        self.addon_id = addon_id
        self.firefox = firefox
        self.origin = f"moz-extension://{origin}/"

    def js(self, expression, *args):
        return self.firefox.execute_script("return " + expression, script_args=args, sandbox=None)

    def install(self, path, *, signed_version=None, old=False):
        from marionette_driver.addons import Addons

        self.firefox.navigate("about:blank")
        addon = Addons(self.firefox).install(str(path), temp=signed_version is None)
        require(addon == self.addon_id, "Firefox installed a different ID")
        self.open(signed_version or path.stem, old=old)

    def open(self, version, *, old=False):
        self.firefox.navigate(self.origin + ("src/options/options.html" if old else "popup.html"))
        require(self.js("[browser.runtime.id, browser.runtime.getManifest().version]") == [self.addon_id, version],
                f"Expected active version {version} under the same ID")

    def storage(self):
        return self.js("browser.storage.local.get(null)")

    def scripts(self):
        return self.js("browser.scripting.getRegisteredContentScripts()")

    def click(self, label):
        button = wait(lambda: self.js("[...document.querySelectorAll('button')].find(b => b.innerText.trim() === arguments[0])", label),
                      f"Missing button: {label}")
        button.click()


@contextmanager
def profile(binary, work, extra_origins=None, proxy_port=1, prefs=None):
    from marionette_driver.marionette import Marionette

    origin = str(uuid.uuid4())
    firefox = Marionette(
        bin=binary, port=0, headless=True, workspace=str(work),
        gecko_log=str(work / "gecko.log"), app_args=["-remote-allow-system-access"],
        prefs={
            "extensions.webextensions.uuids": json.dumps({ID: origin, **(extra_origins or {})}),
            "extensions.update.enabled": False,
            "network.proxy.type": 1,
            "network.proxy.http": "127.0.0.1", "network.proxy.http_port": proxy_port,
            "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": proxy_port,
            **(prefs or {}),
        },
    )
    try:
        print("Headless Firefox", firefox.start_session({"acceptInsecureCerts": proxy_port != 1})["browserVersion"])
        yield Profile(firefox, origin)
    finally:
        firefox.cleanup()


def check_migration(records, pct=75):
    require(records["schema"] == 1 and not SEED.keys() & records.keys(), "Legacy keys survived migration")
    device = records["device"]
    note = device["upgradeNote"]
    require(note["state"] == "pending" and note["opened"] and device["consent"] is None and not device["syncOn"],
            "Expected a pending note without consent or sync")
    details = note["details"]
    require(details["from"] == "1.4.5" and details["credentialsDeleted"], "Wrong source or credential history")
    require(details["autoAdd"] == {"kept": 1, "dropped": 1}, "Invalid playlist cleanup")
    require(details["pct"] == {"value": pct, "wasUnset": False, "authorised": True}, "Wrong authorization history")
    settings = records["doc:settings"]["data"]
    auto = settings["autoAdd"]
    keys = settings["shortcuts"]
    require(auto["on"] and auto["pct"] == pct and auto["feedback"] and keys["on"] and keys["feedback"],
            "Lost settings or feedback")
    row, = keys["list"]
    require(row["key"] == dict(code="KeyS", char="s", shift=True, ctrl=False, alt=False, meta=False),
            "Lost Shift+S")
    unclaimed = records["unclaimed"]
    require(unclaimed["autoAdd"] == [PLAYLIST] and unclaimed["shortcutPlaylist"] == TARGET
            and unclaimed["originalShortcutId"] == row["id"], "Lost or reassigned unclaimed targets")
    require(not any(k.startswith(("doc:setup:", "doc:filter:")) for k in records), "Unexpected account claim")


def check_empty(p, legacy, candidate):
    if legacy:
        p.install(legacy, signed_version="1.4.5", old=True)
        require(not p.storage(), "Unexpected data in untouched 1.4.5")
    p.install(candidate)
    wait(lambda: p.storage().get("schema") == 1, "Missing initial schema")
    wait(lambda: p.js("document.body.innerText.includes('Waiting for your OK')"), "Missing consent prompt")
    records = p.storage()
    device = records.get("device", {})
    require(not device.get("upgradeNote") and not device.get("consent") and "unclaimed" not in records,
            "Unexpected migration or consent")
    require(not p.scripts(), "Content scripts before consent")
    tabs = p.firefox.window_handles
    if legacy:
        require(len(tabs) == 1, "Unexpected tab on untouched update")
        wait(lambda: p.js("[...document.querySelectorAll('button')].some(b => b.innerText.trim() === 'Review')"),
             "Missing Review button on untouched update")
        print("PASS untouched 1.4.5 update")
    else:
        require(len(tabs) == 2, "Expected first-run tab")
        p.firefox.switch_to_window(next(tab for tab in tabs if tab != p.firefox.current_window_handle))
        require(p.firefox.get_url() == p.origin + "onboarding.html", "Wrong first-run tab")
        print("PASS fresh install")


def check_resume(p, legacy, candidate, pending):
    p.install(legacy, signed_version="1.4.5", old=True)
    interrupted = {**SEED, **deepcopy(pending)}
    del interrupted["schema"]
    interrupted["device"]["upgradeNote"]["opened"] = False
    p.js("browser.storage.local.set(arguments[0])", interrupted)
    require(p.storage() == interrupted, "Could not seed the interrupted batch")
    p.install(candidate)
    wait(lambda: p.storage().get("schema") == 1, "Cleanup did not resume")
    wait(lambda: p.storage()["device"]["upgradeNote"]["opened"], "Missing resumed note")
    resumed = p.storage()
    check_migration(resumed)
    require(resumed == pending, "Resume changed the canonical batch")
    print("PASS simulated interruption after the canonical batch")


def use_legacy_pages(p):
    """Saves SEED through 1.4.5's own options page and popup. Only the tokens need a write, since Google issues them."""
    enter = "((e, value) => { e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })) })"
    for field in ("clientID", "clientSecret"):
        p.js(f"{enter}(document.getElementById(arguments[0]), arguments[1])", field, SEED[field])
    p.js("browser.storage.local.set(arguments[0])", {name: SEED[name] for name in ("accessToken", "refreshToken")})
    p.firefox.navigate(p.origin + "src/popup/popup.html")
    wait(lambda: p.js("document.querySelector('.playlist')"), "1.4.5's popup didn't load")
    p.js("document.getElementById('addButton').click()")
    for index, playlist in enumerate(SEED["playlists"]):
        p.js(f"{enter}(document.querySelectorAll('.playlist')[arguments[0]], arguments[1])", index, playlist)
    p.js(f"{enter}(document.getElementById('addToPlaylistShortcutField'), arguments[0])", SEED["addToPlaylistID"])
    p.js(f"{enter}(document.getElementById('watchPercentageSlider'), arguments[0])", SEED["requiredWatchPercentage"])
    p.js("document.getElementById('toastToggle').click()")
    p.js("document.getElementById('recordShortcutButton').click()")
    for key in ("Shift", "S"):
        p.js("document.dispatchEvent(new KeyboardEvent('keydown', { key: arguments[0], bubbles: true }))", key)
    wait(lambda: p.storage() == SEED, "1.4.5's pages saved something else than the seed")


def pause_upgrade(p, legacy, candidate, signed_version=None):
    p.install(legacy, signed_version="1.4.5", old=True)
    use_legacy_pages(p)
    p.install(candidate, signed_version=signed_version)
    wait(lambda: p.storage().get("device", {}).get("upgradeNote", {}).get("opened"), "No upgrade note")
    pending = p.storage()
    check_migration(pending)
    require(not p.scripts(), "Content scripts before consent")
    tabs = p.firefox.window_handles
    require(len(tabs) == 2, "Expected one background note tab")
    main = p.firefox.current_window_handle
    p.firefox.switch_to_window(next(tab for tab in tabs if tab != main))
    require(p.firefox.get_url() == p.origin + "onboarding.html", "Wrong upgrade tab")
    p.click("Not now")
    wait(lambda: p.js("document.body.innerText.includes('Everything stays paused')"), "No pause confirmation")
    check_migration(p.storage())
    require(not p.scripts(), "Content scripts after Not now")
    print("PASS configured upgrade, pending consent and Not now")
    return pending, main


def upgrade(p, legacy, candidate, signed_version=None):
    pending, main = pause_upgrade(p, legacy, candidate, signed_version)
    p.js("document.querySelector('#kept-shortcuts')").click()
    p.click("Agree and turn on 1 feature")
    scripts = wait(p.scripts, "No scripts after Agree")
    require(all(s["matches"] and all(m.startswith("https://www.youtube.com/") for m in s["matches"]) for s in scripts),
            "Unexpected site after Agree")
    features = [name for script in scripts for name in script["js"] if name.startswith("feature-")]
    require(features == ["feature-auto-add.js"], "Expected only Auto-add to register after Agree")
    saved = p.storage()
    require(saved["device"]["consent"] and saved["device"]["upgradeNote"]["state"] == "done", "Agreement missing")
    settings = saved["doc:settings"]["data"]
    require(settings["autoAdd"]["on"] and not settings["shortcuts"]["on"], "Wrong feature selection")
    require(saved["unclaimed"] == pending["unclaimed"], "Changed unclaimed targets without an account")
    require(not any(k.startswith(("doc:setup:", "doc:filter:")) for k in saved), "Unexpected account claim after Agree")
    p.firefox.switch_to_window(main)
    print("PASS Agree with auto-add only and no account")
    return pending, saved, scripts


def check_rollback(p, rollback, saved):
    p.install(rollback, old=True)
    require(p.storage() == saved, "Rollback changed the profile")
    p.js("""browser.runtime.getBackgroundPage().then(bg => {
        const original = bg.console.error.bind(bg.console)
        const fetch = bg.fetch.bind(bg)
        window.attempts = 0
        bg.fetch = (...args) => {
            window.attempts++
            return fetch(...args)
        }
        window.refusals = 0
        bg.console.error = (...args) => {
            if (args[0] === "[Youtube Playlist Tools]: No access token found") window.refusals++
            original(...args)
        }
    })""")
    for count, action in enumerate(("addVideoToPlaylists", "addVideoToShortcutPlaylist"), 1):
        p.js("browser.runtime.sendMessage({action: arguments[0], videoId: 'testvideo01'})", action)
        wait(lambda: p.js("window.refusals") == count, f"Missing refusal for {action}")
    require(p.js("window.attempts") == 0, "Legacy action attempted a fetch")
    require(p.storage() == saved, "Legacy actions changed migrated data")
    print("PASS rollback refused both legacy actions and preserved data")


def main():
    binary, source, archive = sys.argv[1:]
    legacy = Path(source).resolve()
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        candidate, rollback, repair = packages(work, legacy, Path(archive))
        print("Firefox ZIP SHA-256", sha256(candidate.read_bytes()).hexdigest())
        print(f"Listed 1.4.5, temporary {candidate.stem}, simulated rollback {rollback.stem} and repair {repair.stem}")
        with profile(binary, work) as p:
            pending, saved, scripts = upgrade(p, legacy, candidate)
            check_rollback(p, rollback, saved)
            p.install(repair)
            expected = {s["id"]: s for s in scripts}
            wait(lambda: {s["id"]: s for s in p.scripts()} == expected, "Repair did not restore the same registrations")
            require(p.storage() == saved, "Repair changed settings, consent or unclaimed data")
            print("PASS repair preserved migrated data and restored registrations")
        with profile(binary, work) as p:
            check_resume(p, legacy, candidate, pending)
        with profile(binary, work) as p:
            check_empty(p, legacy, candidate)
        with profile(binary, work) as p:
            check_empty(p, None, candidate)


if __name__ == "__main__":
    main()
