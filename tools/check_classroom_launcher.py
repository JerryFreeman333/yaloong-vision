"""Regression checks for the offline classroom launcher. Run with Python 3.11+."""
import contextlib
import hashlib
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from classroom import serve


def save_manifest(root, version):
    entries = []
    for path in sorted((root / "site").rglob("*")):
        if path.is_file():
            data = path.read_bytes()
            entries.append({"path": path.relative_to(root).as_posix(), "size": len(data),
                            "sha256": hashlib.sha256(data).hexdigest()})
    manifest = {"product": serve.PRODUCT, "version": version, "files": entries}
    canonical = json.dumps(manifest, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    manifest["release_id"] = hashlib.sha256(canonical.encode()).hexdigest()
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return manifest


@contextlib.contextmanager
def listening(server):
    thread = Thread(target=server.serve_forever)
    with server:
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


class LauncherChecks(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="亚龙 课堂 ")
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        assets = self.root / "site/bpx/assets"
        assets.mkdir(parents=True)
        (self.root / "site/index.html").write_bytes(b"home")
        (assets.parent / "index.html").write_bytes(b"bpx")
        (assets / "collision.bin.gz").write_bytes(b"\x1f\x8b")
        (assets / "model.glb").write_bytes(b"glTF")
        (assets / "font.woff2").write_bytes(b"wOF2")
        self.manifest = save_manifest(self.root, "1.0")
        self.messages = self.enterContext(patch.object(serve, "announce"))

    def course_server(self):
        server = serve.ClassroomServer((serve.HOST, 0), serve.CourseRequest)
        server.info, server.site = serve.load_release(self.root)
        server.root = self.root
        return server

    def request(self, port, path, method="GET", **headers):
        connection = HTTPConnection(serve.HOST, port, timeout=2)
        try:
            connection.request(method, path, headers=headers)
            reply = connection.getresponse()
            return reply.status, dict(reply.getheaders()), reply.read()
        finally:
            connection.close()

    def test_course_files_cache_and_paths(self):
        (self.root / "site/unlisted.txt").write_bytes(b"extra")
        with listening(self.course_server()) as port:
            status, headers, home = self.request(port, "/")
            self.assertEqual((status, home), (200, b"home"))
            self.assertEqual(headers["X-Frame-Options"], "SAMEORIGIN")
            self.assertEqual(self.request(port, "/bpx")[1]["Location"], "/bpx/")
            self.assertEqual(self.request(port, "/bpx/?class=1")[2], b"bpx")
            status, headers, data = self.request(port, "/bpx/assets/collision.bin.gz")
            self.assertEqual((status, data), (200, b"\x1f\x8b"))
            self.assertEqual(headers["Content-Type"], "application/gzip")
            self.assertNotIn("Content-Encoding", headers)
            self.assertEqual(headers["Cache-Control"], "no-cache")
            cached = self.request(port, "/bpx/assets/collision.bin.gz",
                                  **{"If-None-Match": headers["ETag"]})
            self.assertEqual(cached[0], 304)
            for file, mime in (("font.woff2", "font/woff2"), ("model.glb", "model/gltf-binary")):
                self.assertEqual(self.request(port, "/bpx/assets/" + file, method="HEAD")[1]["Content-Type"], mime)
            self.assertEqual(self.request(port, "/", Host="localhost")[0], 403)
            for url in ("/manifest.json", "/unlisted.txt", "/bpx/assets/", "/../manifest.json"):
                self.assertEqual(self.request(port, url)[0], 404)

    def test_link_outside_release_is_rejected(self):
        with listening(self.course_server()) as port:
            asset = self.root / "site/bpx/assets/model.glb"
            asset.unlink()
            try:
                asset.symlink_to(self.root / "manifest.json")
            except OSError as error:
                self.skipTest(f"Cannot create test symlink: {error}")
            self.assertEqual(self.request(port, "/bpx/assets/model.glb")[0], 404)
            with self.assertRaisesRegex(ValueError, "校验失败"):
                serve.load_release(self.root)

    def test_corruption_and_missing_files(self):
        page = self.root / "site/index.html"
        page.write_bytes(b"oops")  # same size as the original
        for state in ("corrupt", "missing"):
            if state == "missing":
                page.unlink()
            self.assertEqual(serve.run(self.root, no_browser=True), 1)
            self.assertIn("CL01", self.messages.call_args.args[0])
        self.manifest["version"] = "other"
        (self.root / "manifest.json").write_text(json.dumps(self.manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "清单校验值"):
            serve.load_release(self.root)

    def test_repeat_launch_and_other_release(self):
        with listening(self.course_server()) as port:
            self.assertEqual(serve.run(self.root, no_browser=True, port=port), 0)
            save_manifest(self.root, "2.0")
            self.assertEqual(serve.run(self.root, no_browser=True, port=port), 1)
            self.assertIn("CL02", self.messages.call_args.args[0])

    def test_foreign_server_and_browser_fallback(self):
        class OtherRequest(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_error(404)

            def log_message(self, *args):
                pass

        with listening(ThreadingHTTPServer((serve.HOST, 0), OtherRequest)) as port:
            self.assertEqual(serve.run(self.root, no_browser=True, port=port), 1)
            self.assertIn("CL03", self.messages.call_args.args[0])
        with patch.object(serve.webbrowser, "open", return_value=False):
            self.assertFalse(serve.open_browser("http://127.0.0.1:5318/"))
            self.assertIn("CL04", self.messages.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
