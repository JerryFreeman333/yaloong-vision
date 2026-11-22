"""Serve the unpacked classroom release using only the bundled Python standard library."""
import argparse
import errno
import hashlib
import json
import os
import re
import shutil
import socket
import sys
import tempfile
import webbrowser
from datetime import datetime
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import unquote

HOST = "127.0.0.1"
PORT = 5318
PRODUCT = "yalong-offline-classroom"
STATUS = "/__classroom/status"
MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
    ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary",
    ".wasm": "application/wasm", ".gz": "application/gzip", ".woff2": "font/woff2",
    ".woff": "font/woff", ".webp": "image/webp", ".gif": "image/gif", ".png": "image/png",
    ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".ico": "image/x-icon",
}


def announce(message):
    print(message, flush=True)
    try:
        log = Path(tempfile.gettempdir()) / "yalong-classroom.log"
        with log.open("a", encoding="utf-8") as stream:
            print(datetime.now().astimezone().isoformat(timespec="seconds"), message, file=stream)
    except OSError:
        pass  # Read-only profiles can still use the classroom.


def checked_path(root, name):
    # Package paths use forward slashes on every platform. Disallow drive names,
    # NTFS alternate streams, Win32 aliases and ambiguous relative components.
    parts = name.split("/")
    if (re.search(r'[\\:<>"|?*\x00-\x1f]', name) or
            any(part in ("", ".", "..") or part.endswith((" ", ".")) for part in parts)):
        raise ValueError("文件清单路径无效")
    path = root.joinpath(*parts)
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError("发行文件路径无效")
    return path


def load_release(root):
    manifest = json.loads(checked_path(root, "manifest.json").read_text(encoding="utf-8"))
    info = {key: manifest[key] for key in ("product", "version", "release_id")}
    if info["product"] != PRODUCT or not all(
        isinstance(value, str) and 0 < len(value) <= 128 and value.isprintable() for value in info.values()
    ):
        raise ValueError("产品或版本标识无效")
    del manifest["release_id"]
    canonical = json.dumps(manifest, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    if hashlib.sha256(canonical.encode()).hexdigest() != info["release_id"]:
        raise ValueError("发行清单校验值不符")
    announce(f"正在校验课堂版 {info['version']}。")
    site = {}
    seen = set()
    for entry in manifest["files"]:
        name = entry["path"]
        if (not isinstance(name, str) or name.casefold() in seen or
                type(entry["size"]) is not int or entry["size"] < 0 or
                not re.fullmatch(r"[0-9a-f]{64}", entry["sha256"])):
            raise ValueError("文件清单记录无效")
        seen.add(name.casefold())
        try:
            path = checked_path(root, name)
            with path.open("rb") as stream:
                if (os.fstat(stream.fileno()).st_size != entry["size"] or
                        hashlib.file_digest(stream, "sha256").hexdigest() != entry["sha256"]):
                    raise ValueError("校验值不符")
        except (OSError, ValueError, RuntimeError):
            raise ValueError(f"发行文件校验失败（{name!r}）") from None
        if name.startswith("site/"):
            site["/" + name.removeprefix("site/")] = entry
    if "/index.html" not in site:
        raise ValueError("文件清单中缺少课堂首页")
    return info, site


class ClassroomServer(ThreadingHTTPServer):
    # Ensure Windows never distributes requests between two listeners on this port.
    allow_reuse_address = os.name != "nt"
    allow_reuse_port = False

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class CourseRequest(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # URLs, query strings and any other browser-provided data stay out of the log.
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        super().end_headers()

    def do_GET(self):
        self.send_file(body=True)

    def do_HEAD(self):
        self.send_file(body=False)

    def send_file(self, body):
        if self.headers.get_all("Host") != [f"{HOST}:{self.server.server_port}"]:
            self.send_error(403)
            return
        try:
            url = unquote(self.path.partition("?")[0], errors="strict")
        except UnicodeError:
            self.send_error(400)
            return
        if url == STATUS:
            payload = json.dumps(self.server.info).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if body:
                self.wfile.write(payload)
            return
        if url.endswith("/"):
            url += "index.html"
        elif url + "/index.html" in self.server.site:
            self.send_response(301)
            self.send_header("Location", self.path.partition("?")[0] + "/")
            self.end_headers()
            return
        entry = self.server.site.get(url)
        if entry is None:
            self.send_error(404)
            return
        try:
            path = checked_path(self.server.root, entry["path"])
            stream = path.open("rb")
        except (OSError, ValueError, RuntimeError):
            self.send_error(404)
            return
        with stream:
            if os.fstat(stream.fileno()).st_size != entry["size"]:
                self.send_error(503)
                return
            etag = '"' + entry["sha256"] + '"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("ETag", etag)
            self.send_header("Content-Type", MIME.get(path.suffix.lower(), "application/octet-stream"))
            self.send_header("Content-Length", str(entry["size"]))
            self.end_headers()
            if body:
                try:
                    shutil.copyfileobj(stream, self.wfile)
                except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
                    pass  # A browser can cancel a large model request when navigating away.


def listener_status(port):
    # A fixed local connection bypasses system proxies and never follows redirects.
    connection = HTTPConnection(HOST, port, timeout=2)
    try:
        connection.request("GET", STATUS)
        reply = connection.getresponse()
        if reply.getheader("X-BPX-Project") == "black-panther-x":
            return {"product": PRODUCT}  # The original BPX launcher has no release id.
        if reply.status == 200:
            status = json.loads(reply.read(2048))
            if isinstance(status, dict):
                return status
    except (OSError, HTTPException, ValueError):
        pass
    finally:
        connection.close()
    return {}


def open_browser(url):
    try:
        if webbrowser.open(url):
            return True
    except (webbrowser.Error, OSError):
        pass
    announce(f"[CL04] 请手动在校方指定的浏览器中打开 {url}")
    return False


def run(root, *, no_browser=False, port=PORT):
    root = root.resolve()
    url = f"http://{HOST}:{port}/"
    announce(f"启动亚龙虚拟仿真，平台 {sys.platform}，端口 {port}。")
    try:
        info, site = load_release(root)
    except (OSError, ValueError, TypeError, KeyError, RuntimeError) as error:
        detail = str(error) if type(error) is ValueError else type(error).__name__
        announce(f"[CL01] {detail}。请核对学校公布的 ZIP 校验值，重新完整解压。")
        return 1

    try:
        server = ClassroomServer((HOST, port), CourseRequest)
    except OSError as error:
        status = listener_status(port)
        if status == info:
            announce(f"课堂版 {info['version']} 已启动，可继续使用 {url}")
            return 0 if no_browser or open_browser(url) else 1
        if status.get("product") == PRODUCT:
            announce("[CL02] 另一个版本正在运行。请先关闭原启动窗口，再启动本版。")
        elif (error.errno in (errno.EADDRINUSE, errno.EACCES) or
              getattr(error, "winerror", None) in (10048, 10013)):
            announce(f"[CL03] 端口 {port} 已被占用或受限。请联系机房 IT 检查后重试。")
        else:
            announce(f"[CL03] 本机服务启动失败（系统错误 {error.errno}）。请联系机房 IT。")
        return 1

    with server:
        server.info, server.site, server.root = info, site, root
        announce(f"课堂版 {info['version']} 已就绪。请在校方指定的浏览器中打开 {url}")
        announce("上课期间请保留此窗口。按 Ctrl+C 或关闭窗口结束服务。")
        if not no_browser:
            Thread(target=open_browser, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true", help="仅启动服务")
    options = parser.parse_args()
    sys.exit(run(Path(__file__).resolve().parents[1], no_browser=options.no_browser))
