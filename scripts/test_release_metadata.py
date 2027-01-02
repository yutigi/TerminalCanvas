import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("release-metadata.py").resolve()


class ReleaseReservationTests(unittest.TestCase):
    def test_workflow_changes_block_new_tags_but_allow_reusing_reserved_tags(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            checkout = root / "checkout"
            checkout.mkdir()
            remote = root / "remote.git"
            summary = root / "summary.md"

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=checkout, text=True).strip()

            def reserve(source):
                return subprocess.run(
                    [sys.executable, str(SCRIPT), "reserve", source], cwd=checkout,
                    env={**os.environ, "GITHUB_STEP_SUMMARY": str(summary)},
                    capture_output=True, text=True, check=True,
                ).stdout.strip()

            git("init", "--bare", str(remote))
            git("init", "-b", "main")
            git("config", "user.name", "Release test")
            git("config", "user.email", "release-test@example.test")
            git("config", "commit.gpgsign", "false")
            git("remote", "add", "origin", str(remote))
            workspace = checkout / "Cargo.toml"
            workspace.write_text('[workspace]\nmembers = []\n[workspace.package]\nversion = "0.2.0"\n')
            (checkout / "Cargo.lock").write_text("version = 4\n")
            workflow = checkout / ".github/workflows/ci.yml"
            workflow.parent.mkdir(parents=True)
            workflow.write_text("name: Original CI\n")
            git("add", "Cargo.toml", "Cargo.lock", ".github/workflows/ci.yml")
            git("commit", "-m", "Add original workflow")
            original = git("rev-parse", "HEAD")
            git("commit", "--allow-empty", "-m", "Add change without modifying workflows")
            same_workflows = git("rev-parse", "HEAD")
            git("push", "-u", "origin", "main")

            git("switch", "--detach", original)
            self.assertEqual(reserve(original), "v0.2.0")
            git("switch", "main")
            workflow.write_text("name: Updated CI\n")
            git("commit", "-am", "Update CI workflow")
            current = git("rev-parse", "HEAD")
            git("push", "origin", "main")

            git("switch", "--detach", same_workflows)
            self.assertEqual(reserve(same_workflows), "")
            self.assertEqual(git("tag", "--list"), "v0.2.0")
            self.assertIn("Workflow files changed on main", summary.read_text())
            self.assertEqual(reserve(original), "v0.2.0")

            git("switch", "--detach", current)
            self.assertEqual(reserve(current), "v0.2.1")
            self.assertEqual(git("rev-parse", "v0.2.1^"), current)


if __name__ == "__main__":
    unittest.main()
