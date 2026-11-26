"""Fixtures for the manual, read-only catalog tool. Requires Pillow."""
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from PIL import Image

TOOL = Path(__file__).resolve().parents[1] / "scripts/preview-catalog-import.py"

class CatalogPreview(unittest.TestCase):
    def setUp(self):
        discovery = tempfile.TemporaryDirectory(prefix="t8-catalog-test-")
        self.addCleanup(discovery.cleanup)
        self.root = Path(discovery.name)
        self.repo = self.root / "repo"
        self.base = self.repo / "src/api"
        self.base.mkdir(parents=True)
        for file in ("systemPortraits.ts", "systemCostumes.ts", "systemPoses.ts"):
            (self.base / file).write_text("export const old = []\n", encoding="utf-8")
        self.index = self.base / "maintainedAssets.json"
        self.baseline = b'{"portrait":[],"costume":[],"pose":[]}\n'
        self.index.write_bytes(self.baseline)
        self.image = self.root / "private-source-name.png"
        self.depth = self.root / "private-depth-name.png"
        Image.new("RGB", (200, 260), (0, 42, 80)).save(self.image)
        Image.new("RGB", (200, 260), (110, 110, 110)).save(self.depth)
        self.spec = {
            "kind": "portrait", "id": "T8-ASSET-FIXTURE-PORTRAIT", "title": "样张", "hairLength": "短发", "hairStyle": "短发",
            "rights": {"author": "本机测试", "license": "T8-owned", "evidence": "fixture-only-rights", "redistributionAllowed": True},
            "score": "8.61",
        }

    def run_tool(self, spec, label, depth=False, chosen=None):
        manifest = self.root / (label + ".json")
        manifest.write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
        out = self.root / label
        cmd = [sys.executable, str(TOOL), "--repo", str(self.repo), "--manifest", str(manifest),
               "--image", str(chosen or self.image), "--out", str(out)]
        if depth:
            cmd += ["--depth", str(self.depth)]
        return subprocess.run(cmd, capture_output=True, encoding="utf-8", env={**__import__("os").environ, "PYTHONIOENCODING": "utf-8"}), out

    def test_rights_threshold_and_normalized_output(self):
        for score in ("8.6", "nan", "8.59"):
            denied, out = self.run_tool({**self.spec,"score":score}, "deny-" + score)
            self.assertEqual(denied.returncode, 1, denied.stderr)
            self.assertFalse(out.exists())
        no_rights = copy.deepcopy(self.spec)
        no_rights["rights"]["redistributionAllowed"] = False
        denied, _ = self.run_tool(no_rights, "deny-rights")
        self.assertEqual(denied.returncode, 1)
        valid, out = self.run_tool(self.spec, "ok")
        self.assertEqual(valid.returncode, 0, valid.stderr)
        self.assertEqual(self.index.read_bytes(), self.baseline)
        self.assertFalse((self.repo / "public").exists())
        review = json.loads((out / "review.json").read_text(encoding="utf-8"))
        self.assertEqual(review["manualScore"], "8.61")
        patch = (out / "catalog.patch").read_bytes()
        self.assertEqual(review["patchSha256"], hashlib.sha256(patch).hexdigest())
        self.assertNotIn(b"private-source-name", patch)
        self.assertNotIn(b"fixture-only-rights", patch)
        subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--check", str(out / "catalog.patch")], cwd=self.repo, check=True)
        for asset in review["files"]:
            main = out / "candidate" / "public" / asset["path"]
            self.assertEqual(asset["sha256"], hashlib.sha256(main.read_bytes()).hexdigest())
            with Image.open(main) as opened:
                self.assertEqual(opened.format, "WEBP")
                self.assertNotIn("exif", opened.info)
        denied, _ = self.run_tool(self.spec, "ok")
        self.assertEqual(denied.returncode, 1)  # refuse existing output

    def test_costume_and_pose_metadata_require_explicit_inputs(self):
        rights = self.spec["rights"]
        pose = {"kind":"pose","id":"T8-ASSET-FIXTURE-POSE","title":"转身","system":"全身单人・标准系",
                "category":"站姿","number":"P909","angle":"正面","rights":rights}
        absent, _ = self.run_tool(pose, "missing-depth")
        self.assertEqual(absent.returncode, 1)
        ok, location = self.run_tool(pose, "pose", depth=True)
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertEqual(len(json.loads((location/"review.json").read_text(encoding="utf-8"))["files"]), 4)
        costume = {"kind":"costume","id":"T8-ASSET-FIXTURE-COSTUME","title":"工装","category":"日常休闲","tags":["工装"],
                   "sensitive":False,"rights":rights}
        ok, location = self.run_tool(costume, "costume")
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertEqual(len(json.loads((location/"review.json").read_text(encoding="utf-8"))["files"]), 2)
        self.assertEqual(self.index.read_bytes(), self.baseline)

    def test_duplicate_id_and_duplicate_image_fail_before_creating_candidates(self):
        ok, out = self.run_tool(self.spec, "original")
        self.assertEqual(ok.returncode, 0, ok.stderr)
        subprocess.run(["git", "-c", "core.autocrlf=false", "apply", str(out / "catalog.patch")], cwd=self.repo, check=True)
        for label, spec in [("same-id", self.spec), ("same-pixels", {**self.spec,"id":"T8-ASSET-NEW-CODE"})]:
            rejected, blocked = self.run_tool(spec, label)
            self.assertEqual(rejected.returncode, 1, rejected.stderr)
            self.assertFalse(blocked.exists())

if __name__ == "__main__":
    unittest.main()
