"""Import a fresh full CutFlow audio inventory into the two personal-library folders."""
import argparse
import csv
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def publish(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".sync-", delete=False) as tmp:
        temp = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def extension(data, codec):
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return ".wav"
    if data[4:8] == b"ftyp":
        return ".m4a"
    if data[:4] == b"OggS":
        return ".ogg"
    if data[:4] == b"fLaC":
        return ".flac"
    if codec == "mp3":
        return ".mp3"
    raise ValueError(f"Unrecognized audio container: {codec}")


def sync(inventory, saved, pilot, categories_file=None):
    categories = {}
    if categories_file:
        with categories_file.open(encoding="utf-8-sig", newline="") as source:
            categories = {(row["菜单"], row["文件摘要"]): row["建议主分类"] for row in csv.DictReader(source)}
    with inventory.open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source))
    if not any(row["来源"] == "剪映组合索引" for row in rows):
        raise ValueError("Use the full inventory including preset references")
    blocked = {row["SHA256"] for row in rows if any("孽徒" in row[key] for key in
               ("来源组合", "来源说明或授权备注", "原标签", "名称", "原文件名"))}
    for kind, source, count in [("音效", "公共样式", 12), ("音乐", "音乐库", 5)]:
        folder = saved / ("剪映" + kind)
        folder.mkdir(parents=True, exist_ok=True)
        index = folder / ".cutflow-audio.json"
        old = json.loads(index.read_text()) if index.exists() else {}
        items = {}
        eligible = [r for r in rows if r["来源"] == source and r["类别"] == kind
                    and r["技术状态"] == "可接入" and r["SHA256"] not in blocked]
        if pilot:
            samples = {}
            for row in eligible:
                samples.setdefault(row["实测编码"], row)
            eligible = (list(samples.values()) + [r for r in eligible if r not in samples.values()])[:count]
        copied = 0
        for row in eligible:
            sha = row["SHA256"]
            data = Path(row["核对路径"]).read_bytes()
            if digest(data) != sha:
                raise ValueError(f"Source changed: {row['名称']}")
            name = re.sub(r'[/\\:#?%\x00-\x1f]', ' ', row["名称"]).strip(" .") or kind
            name = name.encode()[:180].decode(errors="ignore")
            filename = old.get(sha, {}).get("file") or f"{name} [{sha[:12]}]{extension(data, row['实测编码'])}"
            if Path(filename).name != filename:
                raise ValueError(filename)
            dest = folder / filename
            if dest.exists():
                if digest(dest.read_bytes()) != sha:
                    raise ValueError(f"Existing file differs: {dest}")
            else:
                publish(dest, data)
                copied += 1
            category = categories.get((folder.name, sha), old.get(sha, {}).get("主分类", "待试听"))
            items[sha] = {"file": filename, "主分类": category, **{k: v for k, v in row.items() if v and k != "核对路径"}}
        # Move retired managed files outside Saved; leave user files alone.
        for sha in old.keys() - items.keys():
            name = old[sha]["file"]
            if Path(name).name != name:
                raise ValueError(name)
            path = folder / name
            if path.exists() and digest(path.read_bytes()) == sha:
                retired = saved.parent / ".cutflow-audio-archive" / folder.name
                retired.mkdir(parents=True, exist_ok=True)
                path.replace(retired / name)
        manifest = json.dumps(items, ensure_ascii=False, indent=2).encode()
        if not index.exists() or index.read_bytes() != manifest:
            publish(index, manifest)
        print(folder.name, len(items), "added", copied)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    parser.add_argument("saved", type=Path)
    parser.add_argument("--pilot", action="store_true", help="Only for an isolated empty Saved folder")
    parser.add_argument("--categories", type=Path, help="Approved category CSV keyed by folder and SHA256")
    args = parser.parse_args()
    if args.pilot and any(args.saved.glob("*/.cutflow-audio.json")):
        parser.error("Use an empty folder for the pilot")
    sync(args.inventory, args.saved, args.pilot, args.categories)
