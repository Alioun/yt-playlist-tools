import json
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import development
import run


def archive(path, version, code, addon_id=run.ID):
    manifest = {"version": version, "browser_specific_settings": {"gecko": {"id": addon_id}}}
    with ZipFile(path, "w") as package:
        package.writestr("manifest.json", json.dumps(manifest))
        package.writestr("background.js", code)
        package.writestr("META-INF/example", "fixture")


class Packages(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)
        self.legacy = self.work / "listed.xpi"
        self.build = self.work / "firefox.zip"
        archive(self.legacy, "1.4.5", "legacy")
        archive(self.build, "2.0.0", "candidate")

    def prepare(self):
        with patch.object(run, "DIGEST", sha256(self.legacy.read_bytes()).hexdigest()):
            return run.packages(self.work, self.legacy, self.build)

    def test_only_the_two_rehearsal_copies_change(self):
        candidate, rollback, repair = self.prepare()
        self.assertEqual(candidate.read_bytes(), self.build.read_bytes())
        for path, version, code in [(rollback, "2.0.1", b"legacy"), (repair, "2.0.2", b"candidate")]:
            with ZipFile(path) as package:
                manifest = json.loads(package.read("manifest.json"))
                self.assertEqual(manifest["version"], version)
                self.assertEqual(manifest["browser_specific_settings"]["gecko"]["id"], run.ID)
                self.assertEqual(package.read("background.js"), code)
                self.assertNotIn("META-INF/example", package.namelist())

    def test_a_later_build_renames_the_scripts(self):
        source = self.work / "2.0.0.xpi"
        archive(source, "2.0.0", 'build = "2.0.0-production"')
        later = run.next_build(self.work, source)
        self.assertEqual(later.stem, "2.0.1")
        with ZipFile(later) as package:
            self.assertEqual(json.loads(package.read("manifest.json"))["version"], "2.0.1")
            self.assertEqual(package.read("background.js"), b'build = "2.0.1-production"')
        archive(source, "2.0.0", "unnamed")
        with self.assertRaises(AssertionError):
            run.next_build(self.work, source)

    def test_rejects_an_unpinned_predecessor(self):
        with self.assertRaises(AssertionError):
            run.packages(self.work, self.legacy, self.build)

    def test_rejects_wrong_id_and_non_updates(self):
        for version, addon_id in [("2.0.0", "dev@example.org"), ("1.4.5", run.ID), ("1.4.4", run.ID)]:
            with self.subTest(version=version):
                archive(self.build, version, "candidate", addon_id)
                with self.assertRaises(AssertionError):
                    self.prepare()

    def test_signed_development_build_requires_the_exact_artifact(self):
        archive(self.build, "1.5.0.307", "other build")
        with patch("sys.argv", ["development.py", "firefox", str(self.legacy), "candidate.zip", str(self.build)]):
            with self.assertRaisesRegex(AssertionError, "signed development artifact"):
                development.main()

    def test_public_rehearsal_outranks_the_previous_four_part_version(self):
        for version in ("1.5.0", "1.5.1", "2.0.0"):
            with self.subTest(version=version):
                candidate = self.work / f"{version}.xpi"
                archive(candidate, version, "public")
                higher = development.public_update(self.work, candidate)
                with ZipFile(higher) as package:
                    manifest = json.loads(package.read("manifest.json"))
                    self.assertEqual(manifest["version"], "1.5.1" if version == "1.5.0" else version)
                    self.assertEqual(manifest["browser_specific_settings"]["gecko"]["id"], run.ID)
                    self.assertEqual(package.read("background.js"), b"public")
        with self.assertRaises(AssertionError):
            development.public_update(self.work, self.work / "1.4.6.xpi")
