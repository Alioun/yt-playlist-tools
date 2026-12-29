"""Rehearse the transition from the former shared development ID."""

import json
import os
import subprocess
import sys
import tempfile
import uuid
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

from run import Profile, pause_upgrade, profile, public_package, require, upgrade, wait, with_manifest

DEV_ID = "{5544b530-3003-4c1d-8773-dc02cc7fd803}"
PREVIOUS = "1.5.0.307"
DIGEST = "f8f652091c159289dbad973eb09552783ca23bd121e4adefc712981d3138c4e1"


def development_package(work, candidate, number):
    manifest = work / "manifest.json"
    with ZipFile(candidate) as archive:
        manifest.write_bytes(archive.read("manifest.json"))
    env = {**os.environ, "GITHUB_RUN_NUMBER": str(number), "FIREFOX_EXTENSION_ID": DEV_ID}
    for action in ("prepare", "check"):
        subprocess.run(["bun", "--no-env-file", "scripts/firefox-dev.ts", action, manifest],
                       check=True, env=env, stdout=subprocess.DEVNULL)
    return with_manifest(work, candidate, f"{candidate.stem}.{number}", manifest.read_bytes())


def check_copy(copy, version, records, scripts):
    copy.open(version)
    wait(lambda: copy.js("document.querySelector('#popup-panel') !== null"), f"{version} popup not ready")
    require(copy.storage() == records, f"{version} changed local data or consent")
    expected = {s["id"]: s for s in scripts}
    wait(lambda: {s["id"]: s for s in copy.scripts()} == expected, f"{version} changed registrations")


def install_isolated(dev, path, agree):
    dev.install(path)
    wait(lambda: dev.js("document.body.innerText.includes('Waiting for your OK')"), "Missing independent consent")
    fresh = dev.storage()
    require(fresh.get("schema") == 1 and not fresh.get("device", {}).get("consent")
            and "doc:settings" not in fresh and "unclaimed" not in fresh and not dev.scripts(),
            "Isolated installation inherited public choices")
    dev.firefox.navigate(dev.origin + "onboarding.html")
    dev.click("Continue without features")
    if agree:
        dev.click("Agree")
        wait(lambda: dev.storage().get("device", {}).get("consent"), "Development consent not saved")
    else:
        dev.click("Not now")
        wait(lambda: dev.js("document.body.innerText.includes('Nothing is running.')"), "Development pause missing")
    records = dev.storage()
    require(bool(records.get("device", {}).get("consent")) == agree and not dev.scripts(),
            "Unexpected development consent or registrations")
    return records


def rehearse(public, dev, legacy, previous, higher, versions, public_agrees):
    if public_agrees:
        _, saved, scripts = upgrade(public, legacy, previous, PREVIOUS)
    else:
        _, main = pause_upgrade(public, legacy, previous, PREVIOUS)
        wait(lambda: public.storage()["device"]["upgradeNote"]["seen"], "Note was not marked seen")
        saved, scripts = public.storage(), []
        public.firefox.switch_to_window(main)
    print(f"PASS signed 1.4.5 to signed {PREVIOUS}, public consent {public_agrees}")
    first, *updates = versions
    independent = install_isolated(dev, first, not public_agrees)
    check_copy(public, PREVIOUS, saved, scripts)
    for update in updates:
        dev.install(update)
        check_copy(dev, update.stem, independent, [])
        check_copy(public, PREVIOUS, saved, scripts)
    print("PASS isolated development install and two updates preserved public data and consent")
    public.install(higher)
    check_copy(public, higher.stem, saved, scripts)
    check_copy(dev, versions[-1].stem, independent, [])
    print("PASS public replacement preserved migrated choices and independent development data and consent")


def public_update(work, candidate):
    base = tuple(map(int, candidate.stem.split(".")))
    require(base >= (1, 5, 0), f"Candidate is older than {PREVIOUS}")
    return with_manifest(work, candidate, "1.5.1") if base == (1, 5, 0) else candidate


def main():
    binary, source, archive, artifact, *signed = sys.argv[1:]
    legacy = Path(source).resolve()
    data = Path(artifact).read_bytes()
    require(sha256(data).hexdigest() == DIGEST, f"Expected signed development artifact {PREVIOUS}")
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        previous = work / (PREVIOUS + ".xpi")
        previous.write_bytes(data)
        candidate = public_package(work, legacy, Path(archive))
        higher = public_update(work, candidate)
        versions = [Path(path) for path in signed] or [development_package(work, candidate, n) for n in (308, 309, 310)]
        for path in signed:
            with ZipFile(path) as package:
                require("META-INF/mozilla.rsa" in package.namelist(), "Expected a package signed by Mozilla")
                manifest = json.loads(package.read("manifest.json"))
            require(manifest["browser_specific_settings"]["gecko"]["id"] == DEV_ID and manifest["version"] == Path(path).stem, "Expected the isolated ID")
        print("Source Firefox ZIP SHA-256", sha256(candidate.read_bytes()).hexdigest())
        print("Temporary public version", higher.stem, "and isolated versions", *(p.stem for p in versions))
        for agrees in (True, False):
            origin = str(uuid.uuid4())
            with profile(binary, work, {DEV_ID: origin}) as public:
                dev = Profile(public.firefox, origin, DEV_ID)
                rehearse(public, dev, legacy, previous, higher, versions, agrees)


if __name__ == "__main__":
    main()
