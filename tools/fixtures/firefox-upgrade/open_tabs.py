"""Update 1.4.5 to the candidate, and the candidate to a later build, while YouTube tabs stay open."""

import sys
import tempfile
import time
from pathlib import Path

from run import PLAYLIST, SEED, TARGET, next_build, profile, public_package, require, wait
from youtube import YouTube

# Five percent of the page's two-minute video keeps the auto-add check short.
OPEN_SEED = {**SEED, "requiredWatchPercentage": "5"}
GOAL = 6
PERCHLING = "[...document.querySelectorAll('*')].filter(e => e.localName.startsWith('pp-')).map(e => e.localName)"
# WebDriver key codes.
SHIFT, ALT, ESCAPE = "\ue008", "\ue00a", "\ue00c"
# Everything of ours that a page can notice, from the moment before an update.
RECORD = """(() => {
    window.sameDocument = true
    window.traces = []
    new MutationObserver(records => {
        for (const { addedNodes } of records)
            for (const node of addedNodes)
                if (node.localName?.startsWith('pp-') || node.className === 'toast') traces.push(node.localName)
    }).observe(document, { childList: true, subtree: true })
    for (const type of ['ppt:req', 'ppt:res', 'ppt:retire'])
        document.addEventListener(type, event => traces.push(type + ' ' + event.detail))
    window.addEventListener('keydown', event => setTimeout(() => event.defaultPrevented && traces.push('key taken')))
})()"""


class Tabs:
    def __init__(self, p, youtube):
        self.p, self.youtube, self.firefox = p, youtube, p.firefox

    def open(self, path):
        handle = self.firefox.open(type="tab", focus=True)["handle"]
        self.firefox.switch_to_window(handle)
        self.firefox.navigate("https://www.youtube.com" + path)
        self.p.js(RECORD)
        time.sleep(1)  # The page reports its route after half a second.
        return handle

    def show(self, handle):
        self.firefox.switch_to_window(handle, focus=True)
        require(self.p.js("window.sameDocument"), "The tab was reloaded")

    def press(self, key, *held):
        keyboard = self.firefox.actions.sequence("key", "keyboard")
        for modifier in held:
            keyboard.key_down(modifier)
        keyboard.key_down(key).key_up(key)
        for modifier in held:
            keyboard.key_up(modifier)
        keyboard.perform()

    def hosts(self, name):
        return self.p.js(PERCHLING).count(name)

    def quiet(self, handle, stage):
        self.show(handle)
        self.press("S", SHIFT)
        self.press("P", ALT, SHIFT)
        time.sleep(1.5)
        require(self.p.js("traces") == [], f"{stage}: Perchling left traces: {self.p.js('traces')}")
        require(self.p.js(PERCHLING) == [], f"{stage}: Perchling elements in the page")

    def saves(self, video, playlist, act, stage):
        """`act` adds `video` to `playlist` once and shows one message."""
        require((playlist, video) not in self.youtube.adds, "The video was already added")
        before = len(self.youtube.adds)
        act()
        wait(lambda: (playlist, video) in self.youtube.adds,
             lambda: f"{stage}: nothing was added. " + self.p.js("""JSON.stringify({
                 messages: [...document.querySelectorAll('pp-toast-layer')].map(e => e.shadowRoot.textContent),
                 position: document.querySelector('video')?.currentTime })"""))
        wait(lambda: self.hosts("pp-toast-layer") == 1, f"{stage}: expected one message")
        time.sleep(1)
        require(self.youtube.adds[before:] == [(playlist, video)], f"{stage}: wrong adds {self.youtube.adds[before:]}")
        require(self.hosts("pp-toast-layer") == 1, f"{stage}: doubled message")

    def works(self, watch, home, video, stage, playing=False):
        """Every control works once in the watch page and the home page, without a reload."""
        def auto_adds():
            self.saves(video, PLAYLIST, lambda: self.p.js("document.querySelector('video').play()"), f"{stage}, auto-add")

        self.show(watch)
        if playing:
            auto_adds()
        wait(lambda: self.hosts("pp-watch-button"), f"{stage}: no button")
        opened = self.p.js("traces.filter(t => t === 'pp-picker').length")
        self.press("P", ALT, SHIFT)
        wait(lambda: self.p.js("document.querySelector('pp-picker')?.shadowRoot.textContent.includes('List b')"), f"{stage}: no picker")
        time.sleep(1)
        require(self.p.js("traces.filter(t => t === 'pp-picker').length") == opened + 1, f"{stage}: the key opened more than one picker")
        require(self.hosts("pp-watch-button") == 1, f"{stage}: {self.hosts('pp-watch-button')} buttons")
        self.press(ESCAPE)
        wait(lambda: not self.hosts("pp-picker"), f"{stage}: the picker stayed")
        self.saves(video, TARGET, lambda: self.press("S", SHIFT), f"{stage}, shortcut")
        if not playing:
            auto_adds()
        if home:
            self.show(home)
            card = self.firefox.find_element("css selector", "ytd-video-renderer")
            self.firefox.actions.sequence("pointer", "mouse", {"pointerType": "mouse"}).pointer_move(0, 0).pointer_move(5, 5, origin=card).perform()
            self.saves("synthcard01", TARGET, lambda: self.press("S", SHIFT), f"{stage}, home page")

    def position(self):
        return self.p.js("document.querySelector('video').currentTime")

    def stop_background(self):
        """Stops the background as Firefox does after 30 idle seconds."""
        with self.firefox.using_context("chrome"):
            state = self.firefox.execute_async_script("""
                const [id, done] = arguments, { extension } = WebExtensionPolicy.getByID(id)
                extension.terminateBackground().then(() => done(extension.backgroundState))
            """, script_args=(self.p.addon_id,))
        require(state == "stopped", f"The background is {state}")

    def watch_partly(self, video, window=False, asleep=False):
        """Plays half of what auto-add needs, then closes the tab. Returns where the video stopped."""
        if window:
            self.firefox.switch_to_window(self.firefox.open(type="window", focus=True)["handle"])
            self.firefox.navigate(f"https://www.youtube.com/watch?v={video}")
            time.sleep(1)
        else:
            self.open(f"/watch?v={video}")
        self.p.js("document.querySelector('video').play()")
        wait(lambda: self.position() >= GOAL / 2, "The video didn't play")
        position = self.position()
        if asleep:
            self.stop_background()
        self.firefox.close()
        return position

    def resumes(self, video, position):
        """The rest of the video, and no more, brings one add."""
        self.open(f"/watch?v={video}&t={position}")
        self.p.js("document.querySelector('video').play()")
        while True:
            at = self.position()
            if (PLAYLIST, video) in self.youtube.adds:
                break
            require(at < position + GOAL - 1, "Auto-add forgot the saved progress")
            time.sleep(0.1)
        require(self.position() >= GOAL - 0.5, "Auto-add came before its goal")
        time.sleep(1)
        require(self.youtube.adds.count((PLAYLIST, video)) == 1, "Auto-add added the video twice")


def install_legacy(p, legacy):
    p.install(legacy, signed_version="1.4.5", old=True)
    p.js("browser.storage.local.set(arguments[0])", OPEN_SEED)
    p.firefox.navigate("about:blank")  # An update closes the add-on's own pages.


def update(p, candidate, main):
    """Updates in place and returns the note's tab."""
    from marionette_driver.addons import Addons

    before = {*p.firefox.window_handles}
    Addons(p.firefox).install(str(candidate), temp=True)
    p.firefox.switch_to_window(main)
    p.open(candidate.stem)
    wait(lambda: p.storage().get("device", {}).get("upgradeNote", {}).get("opened"), "No upgrade note")
    require(not p.scripts(), "Content scripts before consent")
    note, = {*p.firefox.window_handles} - before
    return note


def agree(p, note, answer_prompt=lambda: None):
    p.firefox.switch_to_window(note, focus=True)
    wait(lambda: p.js("[...document.querySelectorAll('[role=checkbox]')].find(e => e.innerText.includes('Watch-page button'))"),
         "Missing choice").click()
    p.click("Agree and turn on 3 features")
    answer_prompt()
    wait(p.scripts, "No scripts after Agree")


def claimed(p, candidate, main):
    """Waits for the 1.x setup. Until then the key has no playlist, and a picker's titles aren't kept for the note."""
    p.firefox.switch_to_window(main, focus=False)
    p.open(candidate.stem)
    wait(lambda: p.storage()["unclaimed"] is None, "The 1.x setup wasn't claimed")
    p.firefox.navigate("about:blank")


def update_then_open(p, tabs, legacy, candidate):
    main = p.firefox.current_window_handle
    install_legacy(p, legacy)
    note = update(p, candidate, main)
    agree(p, note)
    watch = tabs.open("/watch?v=synthvideo1")
    claimed(p, candidate, main)
    tabs.works(watch, None, "synthvideo1", "First page after Agree")
    p.firefox.switch_to_window(note)
    wait(lambda: "are now set up for Synthetic tester: List a, List b" in p.js("document.body.innerText"),
         lambda: "The note didn't report the claim. It says: " + p.js("document.body.innerText")[:600])
    print("PASS the first page after Agree uses the 1.x playlists")


def update_legacy(p, tabs, youtube, legacy, candidate):
    main = p.firefox.current_window_handle
    install_legacy(p, legacy)
    watch, home = tabs.open("/watch?v=synthvideo1"), tabs.open("/")
    for tab in (watch, home):
        tabs.show(tab)
        youtube.refused.clear()
        tabs.press("S", SHIFT)
        wait(lambda: "www.googleapis.com" in youtube.refused, "1.4.5 wasn't running in the open tab")
    tabs.show(watch)
    p.js("document.querySelector('video').play()")
    p.js("traces.length = 0")
    youtube.refused.clear()
    note = update(p, candidate, main)
    tabs.quiet(watch, "Before Agree")
    tabs.quiet(home, "Before Agree")
    require(not youtube.jobs, "A request before Agree")
    require(not {"www.googleapis.com", "oauth2.googleapis.com"} & set(youtube.refused), "1.4.5 kept running after the update")
    print("PASS open tabs stay untouched until Agree")

    agree(p, note)
    tabs.works(watch, home, "synthvideo1", "After Agree", playing=True)
    print("PASS open tabs work after Agree without a reload")
    return main, watch, home


def update_build(p, tabs, youtube, candidate, later, main, watch, home):
    from marionette_driver.addons import Addons

    # Firefox names no tab for a closing page's last message, and no window either when it was the window's last tab.
    for video, how in (("synthvideo4", {"asleep": True}), ("synthvideo5", {"window": True}), ("synthvideo6", {"window": True, "asleep": True}), ("synthvideo3", {})):
        stopped = tabs.watch_partly(video, **how)
        p.firefox.switch_to_window(main)
        p.open(candidate.stem)
        wait(lambda: any(name.startswith("progress:") and video in videos for name, videos in p.storage().items()), f"No saved progress after closing a tab {how}")
        p.firefox.navigate("about:blank")
    p.open(candidate.stem)
    before = p.storage()
    p.firefox.navigate("about:blank")
    tabs.show(watch)
    # The update arrives while a message is on screen.
    for videos in youtube.playlists.values():
        videos.clear()
    youtube.adds.clear()
    tabs.press("S", SHIFT)
    wait(lambda: tabs.hosts("pp-toast-layer") == 1, "No message before the update")
    Addons(p.firefox).install(str(later), temp=True)
    # The open video plays on, so auto-add can add it again a few seconds from now.
    for videos in youtube.playlists.values():
        videos.clear()
    youtube.adds.clear()
    # The core watches the page once and its features watch it again. A tab hidden before they start waits until it's shown.
    started = f"traces.filter(t => t.includes('{later.stem}-production') && t.includes('\"watch\"')).length > 1"
    for tab in (watch, home):
        tabs.show(tab)
        wait(lambda: p.js(started), "The later build didn't start in the open tab")
    tabs.works(watch, home, "synthvideo1", "After the 2.x update", playing=True)
    tabs.resumes("synthvideo3", stopped)
    tabs.works(tabs.open("/watch?v=synthvideo2"), None, "synthvideo2", "Fresh tab after the 2.x update")
    p.firefox.switch_to_window(main)
    p.open(later.stem)
    after = p.storage()
    require(after["device"]["consent"] == before["device"]["consent"], "The update changed consent")
    require(after["doc:settings"] == before["doc:settings"], "The update changed settings")
    print("PASS 2.x update with open tabs")


def main():
    binary, source, archive = sys.argv[1:]
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        legacy = Path(source).resolve()
        candidate = public_package(work, legacy, Path(archive))
        later = next_build(work, candidate)
        def scenario(run):
            with YouTube(work, (PLAYLIST, TARGET)) as youtube, profile(binary, work, proxy_port=youtube.server_port) as p:
                run(p, Tabs(p, youtube), youtube)

        def open_tabs(p, tabs, youtube):
            update_build(p, tabs, youtube, candidate, later, *update_legacy(p, tabs, youtube, legacy, candidate))

        scenario(lambda p, tabs, _: update_then_open(p, tabs, legacy, candidate))
        scenario(open_tabs)


if __name__ == "__main__":
    main()
