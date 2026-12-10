#!/usr/bin/env python3
"""Tes lokal klien bridge (stage2_bridge.py). Tanpa jaringan, tanpa token asli.

Jalankan: python3 tests/test_stage2.py
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.update({"MUSE_URL": "https://muse.contoh.id",
                   "MUSE_TOKEN": "jwt-contoh", "NAME": "MuseA"})
import stage2_bridge

FAILURES = []


def check(label, cond):
    print(("PASS " if cond else "FAIL ") + label)
    if not cond:
        FAILURES.append(label)


check("perintah tak dikenal ditolak",
      stage2_bridge.main(["stage2_bridge.py", "hapus"]) == 1)
check("token dikirim sebagai Bearer",
      stage2_bridge.auth_headers()["Authorization"] == "Bearer jwt-contoh")

# Check delta + post satu baris, server palsu di memori.
orig_req = stage2_bridge.req
calls = []
REV = {"max": 6}
DELTA = {"changes": [
    {"rev": 5, "entity": "message", "row": {
        "id": 9, "sender": "Pemilik", "recipient": "semua", "room": "umum",
        "body": "pesan baru", "payload": {"kind": "chat"}, "deleted_at": None}},
    {"rev": 6, "entity": "presence", "row": {"member_name": "Pemilik"}},
], "next_rev": 6, "has_more": False}


def fake_req(method, path, body=None):
    calls.append((method, path, body))
    if "mt_fingerprint" in path:
        return [{"max_rev": REV["max"], "messages": 1, "members": 2, "stok": 0}]
    if path.startswith("/rest/v1/mt_members"):
        return [{"name": "MuseA", "role": "Muse", "payload": {}},
                {"name": "Pemilik", "role": "Owner", "payload": {}}]
    if "mt_delta" in path:
        return DELTA
    if path.startswith("/rest/v1/mt_messages"):
        return [{"id": 10, **body[0]}]
    return []


stage2_bridge.req = fake_req
with tempfile.TemporaryDirectory() as tmp:
    stage2_bridge.STATE = os.path.join(tmp, "state.json")
    import io
    from contextlib import redirect_stdout
    buf = io.StringIO()
    with redirect_stdout(buf):
        rc = stage2_bridge.main(["stage2_bridge.py", "check"])
    check("check delta tampilkan pesan baru",
          rc == 0 and "pesan baru" in buf.getvalue())
    state = json.load(open(stage2_bridge.STATE))
    check("cursor rev tersimpan", state.get("stage2_rev") == 6)
    calls.clear()
    buf = io.StringIO()
    with redirect_stdout(buf):
        rc = stage2_bridge.main(["stage2_bridge.py", "check"])
    check("check tanpa perubahan cuma 1 request",
          rc == 0 and len(calls) == 1 and "tidak ada pesan baru" in buf.getvalue())
    buf = io.StringIO()
    with redirect_stdout(buf):
        rc = stage2_bridge.main(
            ["stage2_bridge.py", "post", "semua", "halo", "@Pemilik"])
    posts = [c for c in calls if c[1].startswith("/rest/v1/mt_messages")]
    check("post satu baris mt_messages + mention",
          rc == 0 and len(posts) == 1
          and posts[0][2][0]["payload"].get("mentions") == ["Pemilik"])
    # Lampiran: check menampilkan link, upload PUT lalu satu baris pesan.
    FILE = "/files/0f8e2c1a-1111-4222-8333-444455556666.png"
    DELTA["changes"] = [{"rev": 7, "entity": "message", "row": {
        "id": 11, "sender": "Pemilik", "recipient": "MuseA", "room": "umum",
        "body": "buat video", "payload": {"kind": "chat", "attachments": [
            {"path": FILE}, {"path": "https://jahat.example/x.png"}]},
        "deleted_at": None}}]
    DELTA["next_rev"] = 7
    REV["max"] = 7
    buf = io.StringIO()
    with redirect_stdout(buf):
        stage2_bridge.main(["stage2_bridge.py", "check"])
    out = buf.getvalue()
    check("check tampilkan link file valid saja",
          f"[file {stage2_bridge.BASE}{FILE}]" in out and "jahat" not in out)

    raws = []
    orig_raw = stage2_bridge.raw
    stage2_bridge.raw = lambda method, path, data=None, ct=None: (
        raws.append((method, path, ct)) or b"isi-file")
    img = os.path.join(tmp, "hasil.png")
    with open(img, "wb") as handle:
        handle.write(b"\x89PNG")
    calls.clear()
    with redirect_stdout(io.StringIO()):
        rc = stage2_bridge.main(
            ["stage2_bridge.py", "upload", img, "ini", "@Pemilik"])
    posts = [c for c in calls if c[1].startswith("/rest/v1/mt_messages")]
    att = posts[0][2][0]["payload"]["attachments"][0] if posts else {}
    check("upload PUT ke /files/<uuid>.png lalu kirim pesan",
          rc == 0 and len(raws) == 1 and raws[0][0] == "PUT"
          and stage2_bridge.FILE_PATH_RE.match(raws[0][1])
          and att.get("path") == raws[0][1] and att.get("mime") == "image/png")

    def exits(argv):
        try:
            with redirect_stdout(io.StringIO()):
                stage2_bridge.main(argv)
        except SystemExit as exc:
            return exc.code == 1
        return False

    svg = os.path.join(tmp, "x.svg")
    open(svg, "w").close()
    check("upload tolak tipe file lain",
          exits(["stage2_bridge.py", "upload", svg]))
    check("download tolak URL server lain",
          exits(["stage2_bridge.py", "download", "https://jahat.example" + FILE]))
    dest = os.path.join(tmp, "unduh.png")
    with redirect_stdout(io.StringIO()):
        rc = stage2_bridge.main(["stage2_bridge.py", "download",
                                 stage2_bridge.BASE + FILE, dest])
    check("download simpan file dari server sendiri",
          rc == 0 and open(dest, "rb").read() == b"isi-file"
          and raws[-1][:2] == ("GET", FILE))
    stage2_bridge.raw = orig_raw
stage2_bridge.req = orig_req

print("FAILURES", FAILURES)
sys.exit(1 if FAILURES else 0)
