#!/usr/bin/env python3
"""Propose catalog additions from explicit files. No source writes, networking or publishing."""
import argparse
from decimal import Decimal, InvalidOperation
from datetime import date
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

try:
    from PIL import Image, ImageChops, ImageOps
except ImportError as exc:
    raise SystemExit("Pillow is required in the Python environment.") from exc

INDEX = Path("src/api/maintainedAssets.json")
ROOTS = {"portrait": "system-portraits", "costume": "system-costumes", "pose": "system-poses"}
AUTHOR_FILES = {"portrait": "systemPortraits.ts", "costume": "systemCostumes.ts", "pose": "systemPoses.ts"}
ANGLES = ("正面", "俯视", "仰视", "侧面", "斜侧")
SYSTEMS = ("全身单人・标准系", "上半身单人", "全身单人・性感系", "双人缠绵")
LICENSES = ("T8-owned", "CC0-1.0", "CC-BY-4.0", "written-permission")
MAX_BYTES = 24 * 1024 * 1024
MAX_PIXELS = 24_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

def require(condition, message):
    if not condition:
        raise ValueError(message)

def fields(value, keys):
    require(isinstance(value, dict) and value.keys() == keys, "清单字段与对应素材类型不匹配。")

def hint(value, limit=80):
    require(isinstance(value, str) and 1 <= len(value.strip()) <= limit, "基础文案缺失或过长。")
    require(not re.search(r"[\x00-\x1f\x7f:/\\@]|apikey|token|secret|skill\.md|密钥", value, re.I), "文案不得包含链接、路径、凭据或本地文档名。")
    return value.strip()

def sha(data):
    return hashlib.sha256(data).hexdigest()

def read_image(path):
    require(path.is_file() and 0 < path.stat().st_size <= MAX_BYTES, "素材须为明确选择的 24 MiB 以内本机文件。")
    with Image.open(path) as image:
        require(image.format in ("PNG", "JPEG", "WEBP") and getattr(image, "n_frames", 1) == 1, "仅接受单帧 PNG、JPEG 或 WebP。")
        require(min(image.size) >= 160 and max(image.size) <= 8192 and image.width * image.height <= MAX_PIXELS, "素材尺寸不满足 160–8192 与 2400 万像素限制。")
        oriented = ImageOps.exif_transpose(image)
        pixels = oriented.convert("RGB")
        # Allocate a fresh image to prevent metadata, ICC profiles or original filenames from being saved.
        return Image.frombytes("RGB", pixels.size, pixels.tobytes())

def pixel_hash(image):
    return sha(f"{image.width}x{image.height}:RGB:".encode() + image.tobytes())

def safe_inside(path, root):
    return path.resolve().is_relative_to(root.resolve())

def approved_fields(spec):
    kind = spec.get("kind") if isinstance(spec, dict) else None
    require(isinstance(kind, str) and kind in ROOTS, "kind 必须为 portrait、costume 或 pose。")
    extras = {"portrait": {"hairLength", "hairStyle", "score"}, "costume": {"category", "tags", "sensitive"},
              "pose": {"system", "number", "category", "angle"}}[kind]
    fields(spec, {"kind", "id", "title", "rights"} | extras)
    require(isinstance(spec["id"], str) and re.fullmatch(r"T8-ASSET-[A-Z0-9][A-Z0-9-]{2,35}", spec["id"]), "ID 须用 T8-ASSET- 开头及大写字母、数字和连字符。")
    rights = spec["rights"]
    fields(rights, {"author", "license", "evidence", "redistributionAllowed"})
    require(rights["redistributionAllowed"] is True and rights["license"] in LICENSES, "需人工确认有公开分发权及许可类型。")
    rights = {"author": hint(rights["author"]), "license": rights["license"], "evidence": hint(rights["evidence"], 100),
              "redistributionAllowed": True}
    title = hint(spec["title"])
    if kind == "portrait":
        try:
            require(type(spec["score"]) in (int, float, str), "须填写人工分数。")
            score = Decimal(str(spec["score"]))
            require(score.is_finite() and Decimal("8.6") < score <= Decimal(10), "人像人工评分须严格高于 8.6，且不超过 10。")
        except InvalidOperation as exc:
            raise ValueError("须填写有效的人工评分。") from exc
        require(spec["hairLength"] in ("短发", "中发", "中长发", "长发"), "发长须为现有分类。")
        detail = {"分区": "正脸参考", "发长": spec["hairLength"], "发型名称": hint(spec["hairStyle"]),
                  "标题": title, "精选": False, "热门": False, "source": "local"}
        audited_score = str(score)
    elif kind == "costume":
        require(type(spec["sensitive"]) is bool, "服装须显式标注 sensitive 为 true 或 false。")
        require(isinstance(spec["tags"], list) and len(spec["tags"]) <= 12, "服装标签最多 12 项。")
        tags = [hint(word, 22) for word in spec["tags"]]
        category = hint(spec["category"], 30)
        require(spec["sensitive"] or category not in ("性感穿搭", "内衣・睡衣"), "该分类必须标记为敏感。")
        detail = {"分类": category, "服装名称": title, "标签": tags, "关键词": " ".join(tags),
                  "敏感": spec["sensitive"], "source": "system", "一级分类": "现实", "来源": "维护者授权"}
        audited_score = None
    else:
        require(spec["system"] in SYSTEMS and spec["angle"] in ANGLES, "须使用项目现有姿势体系和角度。")
        require(isinstance(spec["number"], str) and re.fullmatch(r"P\d{1,4}", spec["number"]), "姿势组编号须形如 P081。")
        detail = {"体系": spec["system"], "姿势编号": spec["number"], "分类": hint(spec["category"], 30), "姿势名称": title, "角度": spec["angle"]}
        audited_score = None
    return kind, detail, rights, audited_score

def git(folder, *command):
    call = subprocess.run(["git", "-c", "core.autocrlf=false", *command], cwd=folder, capture_output=True, check=False)
    require(call.returncode == 0, "Git 未能生成或验证候选补丁（退出码 " + str(call.returncode) + "）。")
    return call.stdout

def write_asset(folder, name, image, fmt):
    target = folder / "public" / name
    target.parent.mkdir(parents=True, exist_ok=True)
    save_args = {"lossless": True, "method": 6} if fmt == "WEBP" else {"quality": 90} if fmt == "JPEG" else {"optimize": True}
    image.save(target, format=fmt, **save_args)
    return target.stat().st_size

def preview(repo, spec, chosen_image, depth, out):
    repo = repo.resolve()
    out = out.resolve()
    require(out.parent.is_dir() and not safe_inside(out, repo) and not out.exists(), "输出必须是仓库外、上级目录已存在的全新目录。")
    kind, detail, rights, score = approved_fields(spec)
    identifier = spec["id"]
    require(safe_inside(repo / INDEX, repo), "索引路径无效。")
    parent_index = (repo / INDEX).read_bytes()
    index = json.loads(parent_index)
    fields(index, set(ROOTS))
    require(all(isinstance(rows, list) and all(isinstance(row, dict) for row in rows) for rows in index.values()), "仓库索引无效。")
    require(all(not any(row.get("id") == identifier for row in rows) for rows in index.values()), "素材 ID 已存在。")
    for candidate_kind, known in AUTHOR_FILES.items():
        source = repo / "src/api" / known
        require(safe_inside(source, repo), "已有目录路径无效。")
        existing = source.read_text(encoding="utf-8")
        require(not re.search(r"[\'\"\x60]" + re.escape(identifier) + r"[\'\"\x60]", existing), "素材 ID 已存在。")
        if kind == candidate_kind == "pose":
            require(not re.search(r"[\'\"\x60]" + detail["姿势编号"] + r"[\'\"\x60]", existing), "该姿势组由原有代码定义，请不要重复加组。")
            require(not any(row.get("姿势编号") == detail["姿势编号"] and row.get("角度") == detail["角度"] for row in index[kind]), "姿势组已存在该角度。")
            require(all(row.get("体系") == detail["体系"] and row.get("姿势名称") == detail["姿势名称"] and row.get("分类") == detail["分类"]
                        for row in index[kind] if row.get("姿势编号") == detail["姿势编号"]), "同一姿势组的体系、名称和分类须一致。")
    require((depth is not None) == (kind == "pose"), "仅姿势需同时显式选择白模和深度图。")
    image = read_image(chosen_image)
    depth_image = read_image(depth) if depth else None
    require(depth_image is None or depth_image.size == image.size, "深度图与白模尺寸须一致。")
    if depth_image is not None:
        r, g, b = depth_image.split()
        require(not ImageChops.difference(r, g).getbbox() and not ImageChops.difference(g, b).getbbox(), "姿势深度图必须是灰度图。")
    pixel = pixel_hash(image)
    require(depth_image is None or pixel_hash(depth_image) != pixel, "白模和深度图不可为同一文件内容。")
    for gallery in ROOTS.values():
        images_dir = repo / "public/assets" / gallery / "img"
        if not safe_inside(images_dir, repo) or not images_dir.is_dir():
            continue
        for original in sorted(images_dir.glob("*")):
            if original.is_file() and original.suffix.lower() in (".webp", ".jpeg", ".jpg", ".png") and safe_inside(original, repo):
                require(original.stem != identifier and pixel_hash(read_image(original)) != pixel, "与内置素材重复（ID 或像素哈希相同）。")
    parent_hash = sha(parent_index)
    with tempfile.TemporaryDirectory(prefix="catalog-review-", dir=out.parent) as tmp:
        temp = Path(tmp)
        stage = temp / "deliverable"
        patch_repo = temp / "source"
        patch_repo.mkdir()
        main = patch_repo / INDEX
        main.parent.mkdir(parents=True)
        main.write_bytes(parent_index)
        git(patch_repo, "init", "-q")
        git(patch_repo, "add", "--", str(INDEX))
        before = git(patch_repo, "write-tree").decode().strip()
        prefix = "assets/" + ROOTS[kind]
        main_img = prefix + "/img/" + identifier + (".png" if kind == "pose" else ".webp")
        thumb_img = prefix + "/thumbs/" + identifier + (".jpg" if kind == "pose" else ".webp")
        main_size = write_asset(patch_repo, main_img, image, "PNG" if kind == "pose" else "WEBP")
        assets = [main_img, thumb_img]
        thumb = image.copy()
        thumb.thumbnail((320, 420), Image.Resampling.LANCZOS)
        write_asset(patch_repo, thumb_img, thumb, "JPEG" if kind == "pose" else "WEBP")
        detail.update({"id": identifier, "catalogAddedOn": date.today().isoformat(), "原图": main_img, "缩略图": thumb_img,
                       "检索": " ".join([identifier, hint(spec["title"]), rights["author"]]),
                       "授权": {"作者": rights["author"], "许可": rights["license"]}})
        if kind == "portrait":
            detail.update({"宽": image.width, "高": image.height, "字节数": main_size})
        elif kind == "costume":
            detail["预览图"] = main_img
        elif depth_image:
            depth_path = prefix + "/img/depth/" + identifier + ".webp"
            depth_thumb = prefix + "/thumbs/depth/" + identifier + ".webp"
            write_asset(patch_repo, depth_path, depth_image, "WEBP")
            depth_image.thumbnail((320, 420), Image.Resampling.LANCZOS)
            write_asset(patch_repo, depth_thumb, depth_image, "WEBP")
            assets.extend([depth_path, depth_thumb])
        index[kind].append(detail)
        main.write_bytes((json.dumps(index, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        git(patch_repo, "add", "--", str(INDEX), *["public/" + path for path in assets])
        patch = git(patch_repo, "diff", "--cached", "--binary", "--full-index", "--no-color", before)
        report = {"schema": 1, "mode": "review-only", "kind": kind, "id": identifier, "operatorDeclaredRights": rights,
                  "manualScore": score, "image": {"width": image.width, "height": image.height, "pixelSha256": pixel},
                  "parentIndexSha256": parent_hash, "candidateIndexSha256": sha(main.read_bytes()), "patchSha256": sha(patch),
                  "files": [{"path": name, "sha256": sha((patch_repo / "public" / name).read_bytes())} for name in assets]}
        for relative in [INDEX, *[Path("public") / name for name in assets]]:
            candidate = stage / "candidate" / relative
            candidate.parent.mkdir(parents=True, exist_ok=True)
            candidate.write_bytes((patch_repo / relative).read_bytes())
        patchfile = stage / "catalog.patch"
        patchfile.write_bytes(patch)
        git(patch_repo, "apply", "--reverse", "--check", str(patchfile))
        git(patch_repo, "apply", "--reverse", str(patchfile))
        require(sha(main.read_bytes()) == parent_hash, "补丁回退后索引哈希不一致。")
        git(patch_repo, "apply", "--check", str(patchfile))
        (stage / "review.json").write_bytes((json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode())
        stage.rename(out)
    return report

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--depth", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    try:
        require(args.manifest.is_file() and args.manifest.stat().st_size <= 12_000, "清单须是 12 KB 内的本机 JSON 文件。")
        report = preview(args.repo, json.loads(args.manifest.read_text(encoding="utf-8-sig")), args.image, args.depth, args.out)
    except (ValueError, OSError, Image.DecompressionBombError) as exc:
        parser.exit(1, f"预检未通过：{exc}\n")
    print(f"候选已生成（未修改图库、未推送）：{args.out.resolve()}")
    print(f"{report['id']}  patch sha256 {report['patchSha256']}")

if __name__ == "__main__":
    main()
