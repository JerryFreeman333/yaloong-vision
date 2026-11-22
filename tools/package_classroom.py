#!/usr/bin/env python3
"""Build or verify the Windows x64 offline classroom package. Run with --help."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
from urllib.request import urlopen
from zipfile import BadZipFile, ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "tools/classroom"
LOCK = json.loads((TEMPLATES / "release-lock.json").read_text(encoding="utf-8"))
PRODUCT = "yalong-offline-classroom"
ENTRIES = ("index.html", "assembly.html", "whole.html", "stations.html", "knee.html", "simulator.html")
# Source of each license in the lockfile-installed build trees.
LICENSES = {
    "bpx": {
        "three": "LICENSE", "react": "LICENSE", "react-dom": "LICENSE", "scheduler": "LICENSE",
        "lucide-react": "LICENSE", "@dimforge/rapier3d-compat": "LICENSE",
        "@fontsource/barlow-condensed": "LICENSE", "@fontsource/ibm-plex-mono": "LICENSE",
        "meshoptimizer": "LICENSE.md", "vite": "LICENSE.md",
    },
    "wrist": {"three": "LICENSE", "lucide-static": "LICENSE"},
}
GENERATED_ASSET = re.compile(r"assets/([\w-]+)-[\w-]{8}\.(js|css|woff2?)", re.ASCII)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def file_hash(path):
    with path.open("rb") as stream:
        sha = hashlib.sha256()
        for block in iter(lambda: stream.read(1 << 20), b""):
            sha.update(block)
        return sha.hexdigest()


def identity(obj):
    return digest(json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode())


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def check(condition, message):
    if not condition:
        raise ValueError(message)


def safe_version(version):
    check(isinstance(version, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,47}", version)
          and not version.endswith("."), "发行版本号须为 1–48 位字母、数字、点或短横线。")
    return version


def release_folder(version):
    return f"亚龙虚拟仿真-课堂版-{safe_version(version)}-win-x64"


def copy(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)


def tree_files(root):
    for item in sorted(root.rglob("*")):
        check(not item.is_symlink(), f"目录含链接：{item}")
        if item.is_file():
            yield item.relative_to(root).as_posix()


def build_inputs(source, course):
    # Only these files and directories enter the temporary npm projects.
    trees = ["src"] if course == "bpx" else ["src", "assets", "licenses"]
    paths = ["package.json", "package-lock.json"]
    if course == "bpx":
        paths += [*ENTRIES, "vite.config.js", *["public/" + p for p in LOCK["bpx_public"]]]
    else:
        paths += ["build.mjs"]
    for name in trees:
        paths += [name + "/" + path for path in tree_files(source / name)
                  if not any(part.startswith(".") for part in Path(path).parts)]
    return sorted(paths)


def snapshot(source, course, destination):
    for name in build_inputs(source, course):
        path = source / name
        check(path.resolve() == path and path.is_file(), f"输入须为常规文件：{path}")
        copy(path, destination / name)
    # Hash the copied snapshot, so concurrent edits cannot change the build after verification.
    source_hash = identity({name: file_hash(destination / name) for name in tree_files(destination)})
    check(source_hash == LOCK["sources"][course],
          f"{course} 构建输入与 release-lock.json 不符，实际 SHA-256 {source_hash}。"
          "请使用归档的源码，旧腕部工程需先应用 wrist-classroom.patch。")
    return {"version": read_json(destination / "package.json")["version"], "sha256": source_hash,
            "package_lock_sha256": file_hash(destination / "package-lock.json")}


def run(*args, cwd):
    command = shutil.which(args[0])
    check(command, f"构建机缺少 {args[0]}")
    subprocess.run([command, *args[1:]], cwd=cwd, check=True)


def license_name(course, package):
    return f"LICENSES/{course}-{package.replace('@', '').replace('/', '-')}.txt"


def stage_licenses(trees, stage):
    notices = []
    for course, packages in LICENSES.items():
        lock = read_json(trees[course] / "package-lock.json")["packages"]
        for package, filename in packages.items():
            dest = license_name(course, package)
            copy(trees[course] / "node_modules" / package / filename, stage / dest)
            version = lock["node_modules/" + package]["version"]
            detail = ""
            if package == "meshoptimizer":
                detail = "（三维课件采用 Three.js 随附的 MeshoptDecoder 1.1，许可正文来自同作者分发包）"
            notices.append(f"{course} · {package} {version} {detail}　{dest}")
    copy(trees["wrist"] / "licenses/teardown.txt", stage / "LICENSES/wrist-teardown.txt")
    copy(stage / "launcher/python/LICENSE.txt", stage / "LICENSES/python.txt")
    notices.extend([
        "腕部拆装组件 · Teardown　LICENSES/wrist-teardown.txt",
        "Python " + LOCK["python"]["version"] + " Windows x64 嵌入式发行包及随附组件　LICENSES/python.txt",
        LOCK["python"]["release_page"],
        "BPX 车间环境 · Machine Shop 02，Poly Haven，CC0　https://polyhaven.com/a/machine_shop_02",
        "腕部车间环境 · Machine Shop 01，Sergej Majboroda，CC0　https://polyhaven.com/a/machine_shop_01",
        "腕部工作台 · Metal Plate 02，Rob Tuytel，CC0　https://polyhaven.com/a/metal_plate_02",
        "Poly Haven 资产许可　https://polyhaven.com/license",
    ])
    (stage / "LICENSES/清单.txt").write_bytes(("\r\n".join(notices) + "\r\n").encode("utf-8-sig"))


def stage_runtime(archive_path, scratch, stage):
    runtime = LOCK["python"]
    if archive_path is None:
        archive_path = scratch / "python-embed.zip"
        print("下载 " + runtime["url"], flush=True)
        with urlopen(runtime["url"], timeout=90) as src, archive_path.open("wb") as out:
            shutil.copyfileobj(src, out)
    check(file_hash(archive_path) == runtime["sha256"], "嵌入式 Python 的 SHA-256 与官网锁定值不符。")
    directory = stage / "launcher/python"
    directory.mkdir(parents=True)
    with ZipFile(archive_path) as archive:
        check(set(archive.namelist()) == set(runtime["files"]), "Python 发行包文件清单不符。")
        for name in runtime["files"]:
            content = archive.read(name)
            check(digest(content) == runtime["files"][name], f"Python 组件损坏：{name}")
            (directory / name).write_bytes(content)


def stage_bpx(project, output):
    run("npm", "run", "build", "--", "--mode", "classroom", "--manifest", cwd=project)
    dist = project / "dist"
    # Vite's build manifest is generated from our six entry points. Public inputs are listed individually.
    generated = set()
    for chunk in read_json(dist / ".vite/manifest.json").values():
        generated.update([chunk["file"], *chunk.get("css", []), *chunk.get("assets", [])])
    for path in sorted(generated):
        check(GENERATED_ASSET.fullmatch(path), f"未识别的 Vite 输出：{path}")
    for name in (*ENTRIES, *LOCK["bpx_public"], *sorted(generated)):
        copy(dist / name, output / name)


def stage_courses(args, scratch, stage):
    trees = {name: scratch / name for name in ("bpx", "wrist")}
    sources = {}
    for course, source in (("bpx", args.bpx_source), ("wrist", args.wrist_source)):
        project = trees[course]
        sources[course] = snapshot(source.resolve(), course, project)
        run("npm", "ci", "--include=dev", "--prefer-offline", "--no-audit", "--no-fund", cwd=project)
    stage_bpx(trees["bpx"], stage / "site/bpx")
    wrist = stage / "site/wrist/index.html"
    run("node", "build.mjs", str(wrist), "--course", "--classroom", cwd=trees["wrist"])
    html = wrist.read_text(encoding="utf-8")
    check('data-entry="course"' in html and 'aria-label="返回课堂首页"' in html and
          all(token not in html for token in ('id="export"', 'AX-25.glb', 'GLTFExporter')),
          "腕部成品与课堂构建策略不符，请检查课程构建输入。")
    copy(trees["wrist"] / "assets/wrist-rear.webp", stage / "site/wrist-preview.webp")
    stage_licenses(trees, stage)
    return sources


def stage_templates(stage, version):
    copy(TEMPLATES / "serve.py", stage / "launcher/serve.py")
    for name, dest in (("index.html", "site/index.html"), ("启动仿真.bat", "启动仿真.bat"),
                       ("使用说明.txt", "使用说明.txt")):
        body = (TEMPLATES / name).read_text(encoding="utf-8-sig").replace("{{VERSION}}", version)
        if name.endswith((".bat", ".txt")):
            body = body.replace("\n", "\r\n")
        encoding = "utf-8-sig" if name.endswith(".txt") else "utf-8"
        (stage / dest).write_bytes(body.encode(encoding))


def required_files():
    names = {"启动仿真.bat", "使用说明.txt", "launcher/serve.py", "site/index.html", "site/wrist/index.html",
             "site/wrist-preview.webp", "LICENSES/wrist-teardown.txt", "LICENSES/python.txt", "LICENSES/清单.txt"}
    names.update("site/bpx/" + p for p in (*ENTRIES, *LOCK["bpx_public"]))
    names.update("launcher/python/" + p for p in LOCK["python"]["files"])
    names.update(license_name(course, package) for course, packages in LICENSES.items() for package in packages)
    return names


def validate_manifest(manifest, version):
    release_id = manifest.pop("release_id")
    check(identity(manifest) == release_id, "发行标识与清单不一致。")
    check(manifest["product"] == PRODUCT and manifest["schema"] == 1, "产品或清单格式错误。")
    safe_version(manifest["version"])
    check(version is None or manifest["version"] == version, "发行版号不符。")
    check(manifest["python"] == {k: v for k, v in LOCK["python"].items() if k != "files"},
          "Python 运行时版本或来源不符。")
    for course, pinned in LOCK["sources"].items():
        check(manifest["sources"][course]["sha256"] == pinned, f"课程源码版本不符：{course}")
    files = {entry["path"]: entry for entry in manifest["files"]}
    check(len(files) == len(manifest["files"]), "清单含重复文件。")
    check(len({p.casefold() for p in files}) == len(files), "存在 Windows 文件名冲突。")
    expected = required_files()
    missing = expected - files.keys()
    check(not missing, f"课堂运行文件缺失：{sorted(missing)}")
    generated = Counter()
    for name in files.keys() - expected:
        match = GENERATED_ASSET.fullmatch(name.removeprefix("site/bpx/")) if name.startswith("site/bpx/") else None
        check(match, f"未批准的发行文件：{name}")
        generated[".".join(match.groups())] += 1
    check(generated == Counter(LOCK["bpx_bundles"]), f"Vite 运行资源与清单不符：{generated}")
    for name, sha in LOCK["python"]["files"].items():
        check(files["launcher/python/" + name]["sha256"] == sha, f"错版 Python 组件：{name}")
    return files


def verify_contents(names, read, version):
    check("manifest.json" in names, "缺少 manifest.json")
    manifest = json.loads(read("manifest.json"))
    files = validate_manifest(manifest, version)
    check(set(names) == set(files) | {"manifest.json"}, "解压内容与发行清单不同，存在缺失或额外文件。")
    for name, entry in files.items():
        data = read(name)
        check(len(data) == entry["size"] and digest(data) == entry["sha256"], f"文件损坏：{name}")
    return manifest["version"]


def verify(path, version=None, sha=None):
    if path.is_dir():
        check(not sha, "--sha256 只用于 ZIP 本体。")
        names = list(tree_files(path))
        return verify_contents(names, lambda name: (path / name).read_bytes(), version)
    if sha is not None:
        check(file_hash(path) == sha.lower(), "ZIP 的 SHA-256 与发布值不同。")
    with ZipFile(path) as archive:
        items = archive.infolist()
        check(items and len(items) < 1000 and sum(i.file_size for i in items) < 512 * 1024**2,
              "ZIP 不符合课堂发行规模。")
        roots = {item.filename.partition("/")[0] for item in items}
        check(len(roots) == 1, "ZIP 须含一个版本目录。")
        prefix = roots.pop() + "/"
        names = []
        for item in items:
            name = item.filename.removeprefix(prefix)
            check(item.filename.startswith(prefix) and not item.is_dir() and
                  stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG), f"ZIP 文件类型不符：{name}")
            names.append(name)
        check(len(names) == len(set(names)), "ZIP 含重复文件。")
        actual = verify_contents(names, lambda name: archive.read(prefix + name), version)
        check(prefix == release_folder(actual) + "/", "ZIP 根目录与发行版号不符。")
        return actual


def check_existing(path, expected):
    check(not path.is_symlink() and path.is_file() and file_hash(path) == expected,
          f"已存在内容不同的同名发行文件。请核对归档或使用新版本号：{path}")


def publish_archive(archive, output):
    sha = file_hash(archive)
    final = output / archive.name
    if os.path.lexists(final):
        check_existing(final, sha)
    checksum = archive.with_suffix(".zip.sha256")
    checksum.write_bytes(f"{sha}  {archive.name}\n".encode())
    # Reserve this version's content first. A retry can complete an interrupted
    # pair. Both inputs are already closed, on the same volume as the destination.
    for source, expected in ((checksum, file_hash(checksum)), (archive, sha)):
        destination = output / source.name
        try:
            os.link(source, destination)
        except FileExistsError:
            check_existing(destination, expected)
    return sha


def build(args):
    folder = release_folder(args.version)
    out = args.output_dir.resolve()
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        scratch = Path(tmp)
        stage = scratch / folder
        stage_runtime(args.python_zip, scratch, stage)
        sources = stage_courses(args, scratch, stage)
        stage_templates(stage, args.version)
        files = [{"path": name, "size": (stage / name).stat().st_size, "sha256": file_hash(stage / name)}
                 for name in tree_files(stage)]
        manifest = {"schema": 1, "product": PRODUCT, "version": args.version, "sources": sources,
                    "python": {k: v for k, v in LOCK["python"].items() if k != "files"}, "files": files}
        manifest["release_id"] = identity(manifest)
        (stage / "manifest.json").write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode())
        archive = scratch / (folder + ".zip")
        with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zf:
            for name in tree_files(stage):
                info = ZipInfo(folder + "/" + name, date_time=(2026, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                zf.writestr(info, (stage / name).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=6)
        verify(archive, args.version)
        sha = publish_archive(archive, out)
        print(f"{out / archive.name}\nSHA-256 {sha}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    produce = commands.add_parser("build", help="从锁定源码构建并校验 ZIP")
    produce.add_argument("--version", required=True)
    produce.add_argument("--bpx-source", type=Path, default=ROOT)
    produce.add_argument("--wrist-source", type=Path, required=True)
    produce.add_argument("--output-dir", type=Path, required=True)
    produce.add_argument("--python-zip", type=Path, help="已缓存的官方 Windows x64 embeddable ZIP")
    validate = commands.add_parser("verify", help="校验 ZIP 或解压后的版本目录")
    validate.add_argument("path", type=Path)
    validate.add_argument("--version")
    validate.add_argument("--sha256", help="由学校可信渠道提供的 ZIP SHA-256")
    args = parser.parse_args()
    try:
        if args.command == "build":
            build(args)
        else:
            print(f"校验通过 · {verify(args.path, args.version, args.sha256)} · {args.path}")
    except (OSError, BadZipFile, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"课堂包校验或构建失败：{exc}\n")


if __name__ == "__main__":
    main()
