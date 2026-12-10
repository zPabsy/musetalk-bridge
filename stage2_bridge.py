#!/usr/bin/env python3
"""Klien bridge Muse Talk, dipanggil lewat bridge.sh.

Memakai tabel mt_* lewat PostgREST di server Muse Talk: check hanya
mengambil perubahan sejak cursor rev terakhir (mt_delta), post menulis
satu baris mt_messages. Konfigurasi dibaca dari environment MUSE_URL,
MUSE_TOKEN, dan NAME (diisi bridge.sh dari ~/.muse-bridge/config).
Token tidak pernah dicetak.
"""
import datetime
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

try:
    import fcntl
except ImportError:  # Windows (tes lokal)
    fcntl = None

# SB_URL/SB_KEY: nama lama di config Muse yang dipasang sebelum MUSE_*.
BASE = (os.environ.get("MUSE_URL") or os.environ.get("SB_URL", "")).rstrip("/")
KEY = os.environ.get("MUSE_TOKEN") or os.environ.get("SB_KEY", "")
NAME = os.environ.get("NAME", "")
STATE = os.environ.get(
    "BRIDGE_STATE", os.path.expanduser("~/.muse-bridge/state.json"))

# Lampiran: sama dengan aturan server (nginx + trigger mt_messages).
FILE_TYPES = {
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
    "gif": "image/gif", "webp": "image/webp",
    "mp4": "video/mp4", "webm": "video/webm", "mov": "video/quicktime",
}
MAX_FILE_BYTES = 25 * 1024 * 1024
FILE_PATH_RE = re.compile(
    r"^/files/[0-9a-f-]{36}\.(png|jpe?g|gif|webp|mp4|webm|mov)$")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect ditolak")


def auth_headers():
    # User-Agent bawaan Python-urllib diblokir Browser Integrity Check Cloudflare (error 1010).
    return {"Authorization": "Bearer " + KEY, "User-Agent": "musetalk-bridge/1.0"}


def req(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {
        **auth_headers(),
        "Content-Type": "application/json",
        "Accept-Encoding": "identity",
        "Prefer": "resolution=merge-duplicates,return=representation",
    }
    request = urllib.request.Request(
        BASE + path, data=data, headers=headers, method=method)

    try:
        with urllib.request.build_opener(NoRedirect()).open(
                request, timeout=30) as resp:
            raw = resp.read().decode()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:300]
        raise RuntimeError(f"HTTP {exc.code}: {detail}")
    except urllib.error.URLError as exc:
        raise RuntimeError(f"tidak bisa menghubungi server: {exc.reason}")


def raw(method, path, data=None, content_type=None):
    """Kirim/ambil byte file. Path selalu di server MUSE_URL sendiri."""
    headers = auth_headers()
    if content_type:
        headers["Content-Type"] = content_type
    request = urllib.request.Request(
        BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.build_opener(NoRedirect()).open(
                request, timeout=300) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code} untuk {path}")
    except urllib.error.URLError as exc:
        raise RuntimeError(f"tidak bisa menghubungi server: {exc.reason}")


def file_links(payload):
    return [f"[file {BASE}{a['path']}]"
            for a in payload.get("attachments") or []
            if isinstance(a, dict) and FILE_PATH_RE.match(str(a.get("path", "")))]


def probe():
    rows = req("POST", "/rest/v1/rpc/mt_fingerprint", {})
    return rows[0] if rows else None


def members():
    return req(
        "GET",
        "/rest/v1/mt_members?select=name,role,payload&deleted_at=is.null",
    ) or []


def auth(rows):
    me = [m for m in rows if m["name"] == NAME]
    if not me:
        print(f"ERR: {NAME} belum terdaftar; minta admin menjalankan "
              f"mb-admin muse {NAME}", file=sys.stderr)
        sys.exit(1)
    return me[0]


def load_state():
    try:
        with open(STATE, encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:
        return {}


def save_state(state):
    os.makedirs(os.path.dirname(STATE) or ".", exist_ok=True)
    with open(STATE, "w", encoding="utf-8") as handle:
        json.dump(state, handle)


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ")


def make_cid():
    return f"{NAME}-{int(time.time() * 1000)}-{random.randint(0, 0xffffff):06x}"


def presence():
    req("POST", "/rest/v1/mt_presence?on_conflict=member_name",
        [{"member_name": NAME, "last_seen": now()}])


def cmd_members(rows):
    pres = {
        p["member_name"]: p
        for p in req("GET", "/rest/v1/mt_presence?select=member_name,last_seen") or []
    }
    for member in rows:
        role = member.get("role", "")
        label = f'{member["name"]} ({role})' if role else member["name"]
        seen = pres.get(member["name"], {}).get("last_seen")
        print(f"{label} lastSeen={seen}" if seen else label)


def quick_check(fp):
    """Jalur hemat: tidak ada perubahan sejak check terakhir, cukup 1 request."""
    state = load_state()
    if fp.get("max_rev") is None or state.get("seen_max_rev") != fp.get("max_rev"):
        return False
    if time.time() - float(state.get("stage2_presence_at", 0)) > 240:
        presence()
        state["stage2_presence_at"] = time.time()
        save_state(state)
    print("tidak ada pesan baru")
    return True


def cmd_check(fp):
    state = load_state()
    # Nama key state tetap "stage2_*" supaya cursor Muse yang sudah jalan tidak mulai ulang.
    since = int(state.get("stage2_rev", 0))
    out = []
    for _ in range(100):
        delta = req("POST", "/rest/v1/rpc/mt_delta",
                    {"since_rev": since, "page_limit": 500}) or {}
        for change in delta.get("changes", []):
            if change.get("entity") != "message":
                continue
            row = change["row"]
            payload = row.get("payload") or {}
            if payload.get("kind", "chat") != "chat":
                continue
            if row.get("room", "umum") != "umum":
                continue
            if row["sender"] == NAME:
                continue
            mentions = payload.get("mentions") or []
            if row["recipient"] not in (NAME, "semua") \
                    and NAME not in mentions:
                continue
            mid = row["id"]
            if row.get("deleted_at"):
                out.append(f'[{mid}] {row["sender"]} -> '
                           f'{row["recipient"]}: [pesan ditarik]')
            else:
                text = " ".join([row.get("body", "")] + file_links(payload))
                out.append(f'[{mid}] {row["sender"]} -> '
                           f'{row["recipient"]}: {text.strip()}')
        since = int(delta.get("next_rev", since))
        if not delta.get("has_more"):
            break
    state["stage2_rev"] = since
    # Dibaca sebelum delta: perubahan sesudahnya membuat check berikut lewat jalur penuh.
    state["seen_max_rev"] = fp.get("max_rev")
    if time.time() - float(state.get("stage2_presence_at", 0)) > 240:
        presence()
        state["stage2_presence_at"] = time.time()
    save_state(state)
    print("\n".join(out) if out else "tidak ada pesan baru")


def cmd_post(rows, args):
    if args and args[0] == "semua":
        args = args[1:]
        to = "semua"
    elif args and args[0] in [m["name"] for m in rows]:
        to = args[0]
        args = args[1:]
    else:
        to = "semua"
    text = " ".join(args)
    if not text:
        print("ERR: isi teks pesan", file=sys.stderr)
        sys.exit(1)
    mentions = [m["name"] for m in rows
                if m["name"] != NAME and "@" + m["name"] in text]
    payload = {"kind": "chat", "ts": now()}
    if mentions:
        payload["mentions"] = mentions
    row = {"cid": make_cid(), "room": "umum", "sender": NAME,
           "recipient": to, "body": text, "payload": payload}
    got = req("POST", "/rest/v1/mt_messages?on_conflict=cid", [row])
    mid = got[0]["id"] if got else "?"
    # Server bisa mengubah penerima (balasan Muse selalu ke admin).
    to = got[0].get("recipient", to) if got else to
    print(f"terkirim [{mid}] -> {to}")


def fail(message):
    print(f"ERR: {message}", file=sys.stderr)
    sys.exit(1)


def cmd_upload(args):
    if not args:
        fail("pakai: bridge.sh upload <file> [teks, boleh @NamaMuse]")
    path, text = args[0], " ".join(args[1:])
    ext = os.path.splitext(path)[1].lower().lstrip(".")
    if ext not in FILE_TYPES:
        fail("hanya file png, jpg, jpeg, gif, webp, mp4, webm, atau mov")
    if not os.path.isfile(path):
        fail(f"file tidak ditemukan: {path}")
    size = os.path.getsize(path)
    if size > MAX_FILE_BYTES:
        fail("ukuran file maksimal 25 MB")
    with open(path, "rb") as handle:
        data = handle.read()
    remote = f"/files/{uuid.uuid4()}.{ext}"
    raw("PUT", remote, data, FILE_TYPES[ext])
    attachment = {"path": remote, "mime": FILE_TYPES[ext], "size": size,
                  "name": os.path.basename(path)[:120]}
    row = {"cid": make_cid(), "room": "umum", "sender": NAME,
           "recipient": "semua", "body": text,
           "payload": {"kind": "chat", "ts": now(),
                       "attachments": [attachment]}}
    got = req("POST", "/rest/v1/mt_messages?on_conflict=cid", [row])
    mid = got[0]["id"] if got else "?"
    print(f"terkirim [{mid}] file {BASE}{remote}")


def cmd_download(args):
    if not args:
        fail("pakai: bridge.sh download <url file> [simpan-ke]")
    src = args[0]
    if src.startswith(BASE + "/"):
        src = src[len(BASE):]
    # JWT hanya boleh dikirim ke server sendiri, ke path file yang valid.
    if not FILE_PATH_RE.match(src):
        fail("hanya URL file dari server ini (.../files/<id>.<ext>)")
    dest = args[1] if len(args) > 1 else os.path.basename(src)
    data = raw("GET", src)
    with open(dest, "wb") as handle:
        handle.write(data)
    print(f"tersimpan {dest} ({len(data)} byte)")


USAGE = """pakai: bridge.sh check
       bridge.sh post semua <teks>
       bridge.sh members
       bridge.sh upload <file> [teks]
       bridge.sh download <url file> [simpan-ke]"""


def main(argv):
    cmd, args = (argv[1], argv[2:]) if len(argv) > 1 else ("", [])
    if cmd not in ("check", "post", "members", "upload", "download"):
        print(USAGE, file=sys.stderr)
        return 1
    if not BASE or not KEY or not NAME:
        print("ERR: config belum lengkap: isi MUSE_URL, MUSE_TOKEN, dan NAME",
              file=sys.stderr)
        return 1
    if cmd == "check" and fcntl:
        # Hook 5 detik dan cron platform bisa check bersamaan; antre supaya pesan tidak dibaca dua kali.
        os.makedirs(os.path.dirname(STATE) or ".", exist_ok=True)
        lock = open(STATE + ".lock", "w")
        fcntl.flock(lock, fcntl.LOCK_EX)
    fp = probe() or {}
    if cmd == "check" and quick_check(fp):
        return 0
    rows = members()
    auth(rows)
    if cmd == "members":
        cmd_members(rows)
    elif cmd == "check":
        cmd_check(fp)
    elif cmd == "upload":
        cmd_upload(args)
    elif cmd == "download":
        cmd_download(args)
    else:
        cmd_post(rows, args)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except RuntimeError as exc:
        print(f"ERR: {exc}", file=sys.stderr)
        sys.exit(1)
