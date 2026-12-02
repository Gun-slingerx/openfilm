"""Install verified CutFlow fonts from its local JSON inventory into the OpenFilm Saved folder."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

NAMES = {
    "Facon": "运动斜体（Facon）", "Great Vibes-Regular": "英文连笔体（Great Vibes）",
    "JYruantang": "剪映软糖体", "SourceHanSansCN-Regular": "思源黑体·常规",
    "ZY Brief": "字语 Brief", "ZY Genial": "字语 Genial",
    **{"台北黑体-" + en: "台北黑体·" + zh for en, zh in
       [("Regular", "常规"), ("Light", "细体"), ("Bold", "粗体")]},
}


def install(inventory, saved):
    target = saved / "剪映字体"
    target.mkdir(parents=True, exist_ok=True)
    rows = []
    with TemporaryDirectory(dir=target) as temp:
        staging = Path(temp)
        for item in json.loads(inventory.read_text()):
            digest = item.get("sha256")
            if not digest:
                continue
            source = Path(item["path"])
            if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
                raise ValueError(f"字体校验失败 {source}")
            label = NAMES.get(item["name"], item["name"])
            file = digest + source.suffix.lower()
            if not (target / file).exists():
                shutil.copyfile(source, staging / file)
            ranges = subprocess.check_output(["fc-scan", "--format", "%{charset}", source], text=True)
            spans = [tuple(int(x, 16) for x in r.split("-")) for r in ranges.split()]
            def covers(c):
                return any(r[0] <= ord(c) <= r[-1] for r in spans)
            sample = "" if all(covers(c) for c in label if re.match(r"[\u3400-\u9fff]", c)) else "Aa 1204"
            preview = "sample-" + file
            subprocess.run(["hb-subset", source, "--no-hinting", "--text=" + label + " Aa 1204", "--output-file=" + str(staging / preview)], check=True)
            rows.append(dict(family="CutFlow · " + label, label=label, file=file, preview=preview,
                             sample=sample, aliases=[item["name"], item["family"], item["postscript"]]))
        if len({r["family"] for r in rows}) != len(rows):
            raise ValueError("字体显示名重复")
        for path in staging.iterdir():
            path.replace(target / path.name)
        manifest = staging / "fonts.json"
        manifest.write_text(json.dumps(rows, ensure_ascii=False, indent=2))
        manifest.replace(target / manifest.name)
    print(f"{len(rows)} 款已接入 {target}")


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("inventory", type=Path)
    args.add_argument("saved", type=Path)
    options = args.parse_args()
    install(options.inventory, options.saved)
