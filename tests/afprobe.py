#!/usr/bin/env python3
"""Headless Firefox verification suite for Anti-Flashbang (stdlib only)."""
from __future__ import annotations

import argparse
import base64
import http.server
import json
import logging
import os
import re
import shutil
import socket
import socketserver
import struct
import subprocess
import tempfile
import threading
import time
import zipfile
import zlib
from pathlib import Path
from typing import Any

LOG = logging.getLogger("afprobe")
EXT_ID = "anti-flashbang@local"
EXT_UUID = "0f0f0f0f-aaaa-4bbb-8ccc-0123456789ab"
VIEWPORT = (640, 480)
CURTAIN_HEX = "#1a1a1a"

EXPECTED_XPI_FILES = {
    "manifest.json",
    "common.js",
    "content.js",
    "background.js",
    "curtain.css",
    "popup.html",
    "popup.js",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
}

PAGES: dict[str, tuple[str, str, dict[str, str] | None]] = {
    "light.html": (
        "<!doctype html><title>light</title><p>Plain article.</p>",
        "text/html",
        None,
    ),
    "dark.html": (
        "<!doctype html><title>dark</title>"
        "<style>html{background:#0b2a4a;color:#eee}</style><p>Dark.</p>",
        "text/html",
        None,
    ),
    "bodybg.html": (
        "<!doctype html><title>bodybg</title>"
        "<style>body{background:#f4f1ea;margin:0;min-height:100vh}</style><p>Body.</p>",
        "text/html",
        None,
    ),
    "clobber.html": (
        "<!doctype html><title>clobber</title>"
        "<style>html{background:#f4f1ea}</style><p>Clobber.</p>"
        "<script>addEventListener('load',()=>setTimeout(()=>"
        "{document.documentElement.className='js theme-light'},300))</script>",
        "text/html",
        None,
    ),
    "wipeattr.html": (
        "<!doctype html><title>wipeattr</title>"
        "<style>html{background:#f4f1ea}</style><p>Wipeattr.</p>"
        "<script>addEventListener('load',()=>setTimeout(()=>{const r=document.documentElement;"
        "for(const a of Array.from(r.attributes))r.removeAttribute(a.name)},300))</script>",
        "text/html",
        None,
    ),
    "replaceroot.html": (
        "<!doctype html><title>replaceroot</title>"
        "<style>html{background:#f4f1ea}</style><p>Orig.</p>"
        "<script>addEventListener('load',()=>setTimeout(()=>{"
        "const h=document.createElement('html');"
        "h.innerHTML='<head><style>html{background:#f4f1ea}</style></head><body><p>Replaced.</p></body>';"
        "document.replaceChild(h,document.documentElement);},300))</script>",
        "text/html",
        None,
    ),
    "docopen.html": (
        "<!doctype html><title>docopen</title>"
        "<style>html{background:#f4f1ea}</style><p>Orig.</p>"
        "<script>addEventListener('load',()=>setTimeout(()=>{"
        "document.open();"
        "document.write('<!doctype html><style>html{background:#f4f1ea}</style><p>Rewritten.</p>');"
        "document.close();},300))</script>",
        "text/html",
        None,
    ),
    "selfbefore.html": (
        "<!doctype html><title>selfbefore</title>"
        "<style>html::before{content:'';position:fixed;right:0;bottom:0;width:60px;height:60px;"
        "background:#cc0000}</style><p>Self before.</p>",
        "text/html",
        None,
    ),
    "strictcsp.html": (
        "<!doctype html><title>strictcsp</title><p>Strict CSP.</p>",
        "text/html",
        {"Content-Security-Policy": "default-src 'none'; style-src 'none'; script-src 'none'"},
    ),
    "raw.svg": (
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">'
        '<rect width="640" height="480" fill="#00aa55"/></svg>',
        "image/svg+xml",
        None,
    ),
    "raw.txt": (
        "plain text document\n",
        "text/plain",
        None,
    ),
    "raw.json": (
        '{"hello": "world"}',
        "application/json",
        None,
    ),
}

MEASURE_JS = """
const de = document.documentElement, b = document.body;
const bg = e => e ? getComputedStyle(e).backgroundColor : null;
const pre = getComputedStyle(de, '::before');
return JSON.stringify({
  htmlBg: bg(de),
  bodyBg: bg(b),
  liftAttr: de ? de.getAttribute('data-anti-flashbang') : null,
  curtainDisplay: pre.display,
  curtainBg: pre.backgroundColor
});
"""


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Marionette:
    """Minimal Marionette protocol v3 client: `len:json` framing over TCP."""

    def __init__(self, port: int, timeout: float = 30.0) -> None:
        deadline = time.time() + timeout
        while True:
            try:
                self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
                break
            except OSError:
                if time.time() > deadline:
                    raise
                time.sleep(0.3)
        self.sock.settimeout(60)
        self.buf = b""
        self.msgid = 0
        self._recv()

    def _read(self) -> bytes:
        chunk = self.sock.recv(65536)
        if not chunk:
            raise ConnectionError("marionette connection closed")
        return chunk

    def _recv(self) -> Any:
        while b":" not in self.buf:
            self.buf += self._read()
        head, rest = self.buf.split(b":", 1)
        size = int(head)
        while len(rest) < size:
            rest += self._read()
        self.buf = rest[size:]
        return json.loads(rest[:size])

    def cmd(self, name: str, params: dict[str, Any] | None = None) -> Any:
        self.msgid += 1
        data = json.dumps([0, self.msgid, name, params or {}]).encode()
        self.sock.sendall(str(len(data)).encode() + b":" + data)
        while True:
            msg = self._recv()
            if msg[0] == 1 and msg[1] == self.msgid:
                if msg[2]:
                    raise RuntimeError(f"{name}: {msg[2]}")
                return msg[3]

    def js(self, script: str, *args: Any, asynchronous: bool = False) -> Any:
        name = "WebDriver:ExecuteAsyncScript" if asynchronous else "WebDriver:ExecuteScript"
        res = self.cmd(name, {"script": script, "args": list(args)})
        return res.get("value") if isinstance(res, dict) else res


def png_pixel(png: bytes, x: int, y: int) -> str:
    """Decode one RGB(A) pixel as #rrggbb from an 8-bit non-interlaced PNG."""
    pos, idat, width, bpp = 8, b"", 0, 4
    while pos < len(png):
        length, ctype = struct.unpack(">I4s", png[pos:pos + 8])
        body = png[pos + 8:pos + 8 + length]
        if ctype == b"IHDR":
            width, _h, depth, color = struct.unpack(">IIBB", body[:10])
            if depth != 8 or color not in (2, 6):
                raise ValueError(f"unsupported PNG depth={depth} color={color}")
            bpp = 4 if color == 6 else 3
        elif ctype == b"IDAT":
            idat += body
        pos += 12 + length
    height = struct.unpack(">I", png[20:24])[0]
    x, y = (x % width), (y % height)
    raw = zlib.decompress(idat)
    stride = width * bpp
    prev = bytearray(stride)
    row = bytearray(stride)
    for r in range(y + 1):
        ftype = raw[r * (stride + 1)]
        line = raw[r * (stride + 1) + 1:(r + 1) * (stride + 1)]
        row = bytearray(stride)
        for i in range(stride):
            a = row[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            v = line[i]
            if ftype == 1:
                v += a
            elif ftype == 2:
                v += b
            elif ftype == 3:
                v += (a + b) // 2
            elif ftype == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                v += a if pa <= pb and pa <= pc else (b if pb <= pc else c)
            row[i] = v & 0xFF
        prev = row
    r, g, b = row[x * bpp:x * bpp + 3]
    return f"#{r:02x}{g:02x}{b:02x}"


def handles_of(m: Marionette) -> list[str]:
    res = m.cmd("WebDriver:GetWindowHandles")
    return res.get("value", res) if isinstance(res, dict) else res


def open_ext_tab(m: Marionette, path: str) -> str:
    before = set(handles_of(m))
    m.cmd("Marionette:SetContext", {"value": "chrome"})
    m.js(
        "const win = Services.wm.getMostRecentWindow('navigator:browser');"
        "const tab = win.gBrowser.addTab(arguments[0], {triggeringPrincipal:"
        " Services.scriptSecurityManager.getSystemPrincipal()});"
        "win.gBrowser.selectedTab = tab; return true;",
        f"moz-extension://{EXT_UUID}/{path}",
    )
    m.cmd("Marionette:SetContext", {"value": "content"})
    deadline = time.time() + 10
    while time.time() < deadline:
        new = [h for h in handles_of(m) if h not in before]
        if new:
            m.cmd("WebDriver:SwitchToWindow", {"handle": new[0]})
            time.sleep(0.6)
            return new[0]
        time.sleep(0.15)
    raise RuntimeError("extension tab did not open")


def shot_px(m: Marionette, x: int = VIEWPORT[0] // 4, y: int = 200) -> str:
    raw = base64.b64decode(m.cmd("WebDriver:TakeScreenshot", {"full": False})["value"])
    return png_pixel(raw, x, y)


def start_server() -> tuple[socketserver.ThreadingTCPServer, int]:
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_a: Any) -> None:
            pass

        def send_body(self, body: bytes, ctype: str, headers: dict[str, str] | None = None) -> None:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (headers or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            p = self.path.split("?")[0].lstrip("/")
            if p in PAGES:
                body, ctype, hdrs = PAGES[p]
                self.send_body(body.encode("utf-8"), ctype, hdrs)
            elif p == "slow.css":
                time.sleep(0.8)
                self.send_body(
                    b"html{background:#0b2a4a;color:#eee}",
                    "text/css",
                    {"Cache-Control": "private, max-age=5"},
                )
            elif p == "slowcss.html":
                self.send_body(
                    b"<!doctype html><head><link rel='stylesheet' href='/slow.css'></head>"
                    b"<body><p>Slow CSS.</p></body>",
                    "text/html",
                )
            elif p == "slowbody-hostile.html":
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(
                    b"<!doctype html><head><style>"
                    b"html::before{background-image:linear-gradient(#fff,#fff);opacity:0;transform:scale(0)}"
                    b"</style></head><body><p>Hostile mid-load.</p>" + b" " * 8192
                )
                self.wfile.flush()
                time.sleep(1.8)
                self.wfile.write(b"</body>")
            elif p == "slowframe.html":
                time.sleep(1.5)
                self.send_body(
                    b"<!doctype html><style>html{background:#f4f1ea}</style><p>Frame.</p>",
                    "text/html",
                )
            elif p == "iframe.html":
                self.send_body(
                    b"<!doctype html><style>html,body{margin:0;background:#ffffff}</style>"
                    b"<iframe src='/slowframe.html' style='width:300px;height:300px;"
                    b"border:0;position:fixed;left:100px;top:100px'></iframe>",
                    "text/html",
                )
            elif p == "bgtab.html":
                self.send_body(
                    b"<!doctype html><head><script>"
                    b"window.__log={dcl:null,lifted:null};"
                    b"document.addEventListener('DOMContentLoaded',()=>{window.__log.dcl=performance.now();});"
                    b"const mo=new MutationObserver(()=>{"
                    b" if(document.documentElement.getAttribute('data-anti-flashbang')==='lifted'"
                    b"    && window.__log.lifted===null){window.__log.lifted=performance.now();mo.disconnect();}"
                    b"});"
                    b"mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-anti-flashbang']});"
                    b"</script></head><body><p>Background tab.</p></body>",
                    "text/html",
                )
            elif p == "csp-blocked-css.html":
                self.send_body(
                    b"<!doctype html><head>"
                    b"<link rel='stylesheet' href='/slow.css'>"
                    b"<script>"
                    b"window.__t={dcl:null,lifted:null};"
                    b"document.addEventListener('DOMContentLoaded',()=>{window.__t.dcl=performance.now();});"
                    b"const mo=new MutationObserver(()=>{"
                    b" if(document.documentElement.getAttribute('data-anti-flashbang')==='lifted'"
                    b"    && window.__t.lifted===null){window.__t.lifted=performance.now();mo.disconnect();}"
                    b"});"
                    b"mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-anti-flashbang']});"
                    b"</script></head><body><p>CSP blocked CSS.</p></body>",
                    "text/html",
                    {"Content-Security-Policy": "style-src 'none'"},
                )
            elif p == "nohrefcss.html":
                self.send_body(
                    b"<!doctype html><head>"
                    b"<link rel='stylesheet'>"
                    b"<script>"
                    b"window.__t={dcl:null,lifted:null};"
                    b"document.addEventListener('DOMContentLoaded',()=>{window.__t.dcl=performance.now();});"
                    b"const mo=new MutationObserver(()=>{"
                    b" if(document.documentElement.getAttribute('data-anti-flashbang')==='lifted'"
                    b"    && window.__t.lifted===null){window.__t.lifted=performance.now();mo.disconnect();}"
                    b"});"
                    b"mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-anti-flashbang']});"
                    b"</script></head><body><p>No-href CSS.</p></body>",
                    "text/html",
                )
            elif p == "altcss.html":
                self.send_body(
                    b"<!doctype html><head>"
                    b"<link rel='alternate stylesheet' title='Alt' href='/slow.css'>"
                    b"<script>"
                    b"window.__t={dcl:null,lifted:null};"
                    b"document.addEventListener('DOMContentLoaded',()=>{window.__t.dcl=performance.now();});"
                    b"const mo=new MutationObserver(()=>{"
                    b" if(document.documentElement.getAttribute('data-anti-flashbang')==='lifted'"
                    b"    && window.__t.lifted===null){window.__t.lifted=performance.now();mo.disconnect();}"
                    b"});"
                    b"mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-anti-flashbang']});"
                    b"</script></head><body><p>Alt CSS.</p></body>",
                    "text/html",
                )
            elif p == "vis-hidden.html":
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(
                    b"<!doctype html><head><style>html{visibility:hidden;background:#ffffff}</style></head>"
                    b"<body><p>Visibility hidden mid-load.</p>" + b" " * 8192
                )
                self.wfile.flush()
                time.sleep(1.6)
                self.wfile.write(b"</body>")
            else:
                self.send_response(404)
                self.end_headers()

    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def write_prefs(profile: Path, port: int) -> None:
    prefs = {
        "marionette.port": port,
        "extensions.webextensions.uuids": json.dumps({EXT_ID: EXT_UUID}),
        "browser.shell.checkDefaultBrowser": False,
        "browser.startup.homepage_override.mstone": "ignore",
        "browser.startup.page": 0,
        "browser.aboutwelcome.enabled": False,
        "datareporting.policy.dataSubmissionEnabled": False,
        "toolkit.telemetry.reportingpolicy.firstRun": False,
        "app.update.disabledForTesting": True,
        "extensions.update.enabled": False,
        "browser.safebrowsing.malware.enabled": False,
        "browser.safebrowsing.phishing.enabled": False,
        "browser.safebrowsing.downloads.enabled": False,
        "network.captive-portal-service.enabled": False,
        "network.connectivity-service.enabled": False,
    }
    lines = [f"user_pref({json.dumps(k)}, {json.dumps(v)});" for k, v in prefs.items()]
    (profile / "user.js").write_text("\n".join(lines) + "\n", encoding="utf-8")


class FirefoxSession:
    def __init__(self, firefox_bin: str, strategy: str = "normal") -> None:
        self.work = Path(tempfile.mkdtemp(prefix="afprobe-"))
        self.profile = self.work / "profile"
        self.profile.mkdir()
        mport = free_port()
        write_prefs(self.profile, mport)
        env = dict(os.environ, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1")
        self.proc = subprocess.Popen(
            [
                firefox_bin,
                "--headless",
                "--marionette",
                "--remote-allow-system-access",
                "-no-remote",
                "-profile",
                str(self.profile),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=env,
        )
        self.m = Marionette(mport)
        sess = self.m.cmd("WebDriver:NewSession", {"pageLoadStrategy": strategy})
        self.browser_version = (sess.get("capabilities") or {}).get("browserVersion", "unknown")
        self.m.cmd("WebDriver:SetWindowRect", {"width": VIEWPORT[0], "height": VIEWPORT[1]})

    def close(self) -> None:
        try:
            self.m.cmd("WebDriver:DeleteSession")
        except Exception:
            pass
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        shutil.rmtree(self.work, ignore_errors=True)


def run_static_checks(repo_root: Path, xpi_path: Path) -> list[str]:
    failures: list[str] = []
    for name in ("common.js", "content.js", "background.js", "popup.js"):
        text = (repo_root / name).read_text(encoding="utf-8")
        if re.search(r"\bchrome\.", text):
            failures.append(f"static: {name} still references chrome.*")
    with zipfile.ZipFile(xpi_path) as zf:
        entries = {n for n in zf.namelist() if not n.endswith("/")}
    if entries != EXPECTED_XPI_FILES:
        missing = sorted(EXPECTED_XPI_FILES - entries)
        extra = sorted(entries - EXPECTED_XPI_FILES)
        failures.append(f"static: XPI manifest mismatch missing={missing} extra={extra}")
    return failures


def check(failures: list[str], name: str, cond: bool, detail: str = "") -> None:
    if cond:
        LOG.info("PASS  %s%s", name, f" ({detail})" if detail else "")
    else:
        msg = f"FAIL  {name}" + (f" ({detail})" if detail else "")
        LOG.error("%s", msg)
        failures.append(msg)


def test_post_load_and_badges(firefox_bin: str, xpi_path: Path, port: int, failures: list[str]) -> str:
    ff = FirefoxSession(firefox_bin, "normal")
    m = ff.m
    try:
        pre_tab = handles_of(m)[0]
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/light.html"})
        m.cmd("Addon:Install", {"path": str(xpi_path), "temporary": True})
        time.sleep(1.0)
        ext_tab = open_ext_tab(m, "popup.html")

        # Pre-existing tab: inspect real browserAction popup DOM or popup host check
        # First switch back to pre_tab and open the browserAction popup via chrome context
        m.cmd("WebDriver:SwitchToWindow", {"handle": pre_tab})
        # Also verify storage seed and then seed localhost exclusion
        m.cmd("WebDriver:SwitchToWindow", {"handle": ext_tab})
        m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "b.storage.local.set({enabled:true, disabledSites:['localhost']}).then(()=>d('ok'));",
            asynchronous=True,
        )
        time.sleep(0.3)

        # Open popup for the pre-existing tab using browser.tabs.query + openPopup or check popup.js logic
        # Verify via chrome context opening the real browserAction popup while pre_tab is active!
        m.cmd("WebDriver:SwitchToWindow", {"handle": pre_tab})
        m.cmd("Marionette:SetContext", {"value": "chrome"})
        opened_popup = m.js(
            "const win = Services.wm.getMostRecentWindow('navigator:browser');"
            "const btn = win.document.getElementById('anti-flashbang_local-browser-action');"
            "if (!btn) return 'no-btn';"
            "btn.click();"
            "return 'clicked';"
        )
        m.cmd("Marionette:SetContext", {"value": "content"})
        # Also query tabs from ext_tab to verify tab.url is exposed for pre-existing tab
        m.cmd("WebDriver:SwitchToWindow", {"handle": ext_tab})
        pre_tab_check = json.loads(m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "b.tabs.query({}).then(async ts=>{"
            " const t = Array.from(ts).find(x=>x.url && x.url.includes('127.0.0.1'));"
            " if(!t) return d(JSON.stringify({found:false}));"
            " let msgErr=null; try { await b.tabs.sendMessage(t.id,{type:'af-get-state'}); } catch(e) { msgErr=e.message; }"
            " d(JSON.stringify({found:true, url:t.url, id:t.id, msgErr}));"
            "});",
            asynchronous=True,
        ))
        check(
            failures,
            "pre-existing-tab-url",
            bool(pre_tab_check.get("found")) and pre_tab_check.get("url", "").startswith("http://127.0.0.1:"),
            f"clicked={opened_popup} {pre_tab_check}",
        )

        # Verify all pages on normal (127.0.0.1) and excluded (localhost)
        expected_px = {
            "light.html": "#ffffff",
            "dark.html": "#0b2a4a",
            "bodybg.html": "#f4f1ea",
            "clobber.html": "#f4f1ea",
            "wipeattr.html": "#f4f1ea",
            "replaceroot.html": "#f4f1ea",
            "docopen.html": "#f4f1ea",
            "selfbefore.html": "#ffffff",
            "strictcsp.html": "#ffffff",
            "raw.svg": "#00aa55",
            "raw.txt": "#ffffff",
            "raw.json": "#ffffff",
        }
        m.cmd("WebDriver:SwitchToWindow", {"handle": pre_tab})
        for host in ("127.0.0.1", "localhost"):
            for page, want in expected_px.items():
                m.cmd("WebDriver:Navigate", {"url": f"http://{host}:{port}/{page}"})
                time.sleep(0.8)
                st = json.loads(m.js(MEASURE_JS))
                px = shot_px(m)
                check(failures, f"{host}/{page} center", px == want, f"got={px} want={want}")
                if page == "selfbefore.html":
                    corner = shot_px(m, -20, -20)
                    check(failures, f"{host}/selfbefore corner", corner == "#cc0000", f"got={corner}")
                if page == "raw.svg":
                    check(failures, f"{host}/raw.svg attr", st["liftAttr"] is None, f"got={st['liftAttr']}")
                elif page != "raw.json":
                    check(failures, f"{host}/{page} lifted", st["liftAttr"] == "lifted", f"got={st['liftAttr']}")

        # Live tabs.sendMessage on 127.0.0.1/light.html
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/light.html"})
        time.sleep(0.5)
        m.cmd("WebDriver:SwitchToWindow", {"handle": ext_tab})
        live_msg = json.loads(m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "b.tabs.query({}).then(async ts=>{"
            " const t = Array.from(ts).find(x=>x.url && x.url.includes('127.0.0.1'));"
            " const st = await b.tabs.sendMessage(t.id, {type:'af-get-state'}, {frameId:0});"
            " const badge = await b.browserAction.getBadgeText({tabId: t.id});"
            " d(JSON.stringify({st, badge}));"
            "});",
            asynchronous=True,
        ))
        check(
            failures,
            "live-sendMessage",
            live_msg["st"] == {"host": "127.0.0.1", "active": True} and live_msg["badge"] == "",
            str(live_msg),
        )

        # Global-OFF badge across global, active web tab, and about:blank
        m.cmd("Marionette:SetContext", {"value": "chrome"})
        m.js(
            "const win=Services.wm.getMostRecentWindow('navigator:browser');"
            "win.gBrowser.addTab('about:blank', {triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});"
            "return true;"
        )
        m.cmd("Marionette:SetContext", {"value": "content"})
        time.sleep(0.3)
        off_badges = json.loads(m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "b.storage.local.set({enabled:false}).then(()=>new Promise(r=>setTimeout(r,400)))"
            ".then(async ()=>{"
            " const globalB = await b.browserAction.getBadgeText({});"
            " const ts = await b.tabs.query({});"
            " const perTab = [];"
            " for (const t of ts) perTab.push({url:t.url||'', badge: await b.browserAction.getBadgeText({tabId:t.id})});"
            " d(JSON.stringify({globalB, perTab}));"
            "});",
            asynchronous=True,
        ))
        check(
            failures,
            "global-off-badge",
            off_badges["globalB"] == "OFF"
            and all(x["badge"] == "OFF" for x in off_badges["perTab"]),
            str(off_badges),
        )

        # Re-enable globally: global "", 127.0.0.1 "", localhost "OFF"
        m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "b.storage.local.set({enabled:true}).then(()=>new Promise(r=>setTimeout(r,400))).then(()=>d('ok'));",
            asynchronous=True,
        )
        m.cmd("WebDriver:SwitchToWindow", {"handle": pre_tab})
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/light.html"})
        time.sleep(0.4)
        m.cmd("WebDriver:Navigate", {"url": f"http://localhost:{port}/dark.html"})
        time.sleep(0.4)
        m.cmd("WebDriver:SwitchToWindow", {"handle": ext_tab})
        on_badges = json.loads(m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "(async ()=>{"
            " const globalB = await b.browserAction.getBadgeText({});"
            " const ts = await b.tabs.query({});"
            " const loc = ts.find(t=>t.url && t.url.includes('localhost'));"
            " const locB = await b.browserAction.getBadgeText({tabId: loc.id});"
            " d(JSON.stringify({globalB, locB}));"
            "})();",
            asynchronous=True,
        ))
        check(
            failures,
            "excluded-badge",
            on_badges["globalB"] == "" and on_badges["locB"] == "OFF",
            str(on_badges),
        )

        # bfcache Back: localhost -> Back -> 127.0.0.1 -> badge should be "" (not "OFF")
        m.cmd("WebDriver:SwitchToWindow", {"handle": pre_tab})
        m.cmd("WebDriver:Back")
        time.sleep(0.6)
        nav_type = m.js("return performance.getEntriesByType('navigation')[0].type;")
        m.cmd("WebDriver:SwitchToWindow", {"handle": ext_tab})
        bf_res = json.loads(m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "(async ()=>{"
            " const ts = await b.tabs.query({});"
            " const t = ts.find(x=>x.url && x.url.includes('127.0.0.1'));"
            " const badge = await b.browserAction.getBadgeText({tabId: t.id});"
            " const st = await b.tabs.sendMessage(t.id, {type:'af-get-state'}, {frameId:0});"
            " d(JSON.stringify({badge, st}));"
            "})();",
            asynchronous=True,
        ))
        check(
            failures,
            "bfcache-back-badge",
            bf_res["badge"] == "" and bf_res["st"] == {"host": "127.0.0.1", "active": True},
            f"nav={nav_type} {bf_res}",
        )

        # Restricted Mozilla domain should not offer a live toggle in menuStateFor
        amo_menu = json.loads(m.js(
            "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
            "b.runtime.getBackgroundPage().then(bg=>"
            " d(JSON.stringify(bg.menuStateFor({url:'https://addons.mozilla.org/en-US/firefox/'}))));",
            asynchronous=True,
        ))
        check(
            failures,
            "restricted-amo-menu",
            amo_menu.get("enabled") is False,
            str(amo_menu),
        )

        # Blocked / no-href / alternate stylesheets must NOT stall lift to 3s
        m.cmd("WebDriver:SwitchToWindow", {"handle": pre_tab})
        for path in ("csp-blocked-css.html", "nohrefcss.html", "altcss.html"):
            m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/{path}"})
            time.sleep(0.5)
            t_info = json.loads(m.js("return JSON.stringify(window.__t);"))
            delta = (t_info["lifted"] - t_info["dcl"]) if (t_info.get("lifted") is not None and t_info.get("dcl") is not None) else 9999
            check(
                failures,
                f"no-stall/{path}",
                t_info.get("lifted") is not None and delta < 300,
                f"delta={delta:.1f}ms raw={t_info}",
            )

        return ff.browser_version
    finally:
        ff.close()


def test_midload_and_bgtab(firefox_bin: str, xpi_path: Path, port: int, failures: list[str]) -> None:
    ff = FirefoxSession(firefox_bin, "none")
    m = ff.m
    try:
        m.cmd("Addon:Install", {"path": str(xpi_path), "temporary": True})
        time.sleep(1.0)

        # Slow CSS: curtain MUST hold (#1a1a1a) while stylesheet is still in flight, then reveal #0b2a4a
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/slowcss.html"})
        time.sleep(0.45)
        px_mid = shot_px(m)
        lifted_mid = m.js("return document.documentElement && document.documentElement.getAttribute('data-anti-flashbang');")
        time.sleep(1.85)
        px_end = shot_px(m)
        lifted_end = m.js("return document.documentElement && document.documentElement.getAttribute('data-anti-flashbang');")
        check(
            failures,
            "slowcss-no-flash",
            px_mid == CURTAIN_HEX and lifted_mid is None and px_end == "#0b2a4a" and lifted_end == "lifted",
            f"mid={px_mid}/{lifted_mid} end={px_end}/{lifted_end}",
        )

        # Hostile mid-load html::before CSS must NOT defeat curtain mid-load
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/slowbody-hostile.html"})
        time.sleep(0.5)
        h_mid = shot_px(m)
        time.sleep(1.8)
        h_end = shot_px(m)
        check(
            failures,
            "hostile-before-midload",
            h_mid == CURTAIN_HEX and h_end == "#ffffff",
            f"mid={h_mid} end={h_end}",
        )

        # html { visibility: hidden } anti-FOUC pattern must NOT hide curtain mid-load
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/vis-hidden.html"})
        time.sleep(0.5)
        v_mid = shot_px(m)
        time.sleep(1.5)
        v_end = shot_px(m)
        check(
            failures,
            "vis-hidden-midload",
            v_mid == CURTAIN_HEX and v_end == "#ffffff",
            f"mid={v_mid} end={v_end}",
        )

        # Iframe mid-load: top-frame-only curtain, slow iframe does not show #1a1a1a
        m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/iframe.html"})
        time.sleep(0.5)
        outer_px = shot_px(m, 20, 20)
        iframe_px = shot_px(m, 200, 200)
        check(
            failures,
            "iframe-no-dark-box",
            outer_px == "#ffffff" and iframe_px != CURTAIN_HEX,
            f"outer={outer_px} iframe={iframe_px}",
        )

        # Background tab lift timing: must not stall ~1s on rAF
        before = set(handles_of(m))
        m.cmd("Marionette:SetContext", {"value": "chrome"})
        m.js(
            "const win=Services.wm.getMostRecentWindow('navigator:browser');"
            "win.gBrowser.addTab(arguments[0], {triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});"
            "return true;",
            f"http://127.0.0.1:{port}/bgtab.html",
        )
        m.cmd("Marionette:SetContext", {"value": "content"})
        time.sleep(1.0)
        new_h = [h for h in handles_of(m) if h not in before][0]
        m.cmd("WebDriver:SwitchToWindow", {"handle": new_h})
        log_data = json.loads(m.js("return JSON.stringify(window.__log);"))
        delta = (log_data["lifted"] - log_data["dcl"]) if log_data["lifted"] and log_data["dcl"] else 9999
        check(
            failures,
            "bgtab-no-raf-stall",
            log_data["lifted"] is not None and delta < 300,
            f"delta={delta:.1f}ms log={log_data}",
        )
    finally:
        ff.close()


def test_nojs_ceiling(firefox_bin: str, xpi_path: Path, port: int, failures: list[str]) -> None:
    tmp_dir = Path(tempfile.mkdtemp(prefix="afnojs-"))
    try:
        with zipfile.ZipFile(xpi_path) as zf:
            zf.extractall(tmp_dir)
        manifest_p = tmp_dir / "manifest.json"
        mf = json.loads(manifest_p.read_text(encoding="utf-8"))
        mf["content_scripts"][0].pop("js", None)
        manifest_p.write_text(json.dumps(mf), encoding="utf-8")

        ff = FirefoxSession(firefox_bin, "normal")
        try:
            ff.m.cmd("Addon:Install", {"path": str(tmp_dir), "temporary": True})
            time.sleep(0.8)
            ff.m.cmd("WebDriver:Navigate", {"url": f"http://127.0.0.1:{port}/dark.html"})
            time.sleep(1.2)
            px_1s = shot_px(ff.m)
            time.sleep(3.5)
            px_5s = shot_px(ff.m)
            check(
                failures,
                "nojs-css-4s-ceiling",
                px_1s == CURTAIN_HEX and px_5s == "#0b2a4a",
                f"at1.2s={px_1s} at4.7s={px_5s}",
            )
        finally:
            ff.close()
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def test_migration(firefox_bin: str, old_xpi: Path, new_xpi: Path, failures: list[str]) -> None:
    cases = [
        ("exclusions", {"enabled": True, "disabledSites": ["example.com"]}, False, True),
        ("global-off", {"enabled": False, "disabledSites": []}, True, False),
    ]
    for label, seed, want_reenable, want_clear in cases:
        ff = FirefoxSession(firefox_bin, "normal")
        try:
            ff.m.cmd("Addon:Install", {"path": str(old_xpi), "temporary": True})
            time.sleep(0.8)
            open_ext_tab(ff.m, "popup.html")
            ff.m.js(
                "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
                "b.storage.local.set(JSON.parse(arguments[0])).then(()=>d('ok'));",
                json.dumps(seed),
                asynchronous=True,
            )
            ff.m.cmd("Addon:Install", {"path": str(new_xpi), "temporary": True})
            time.sleep(1.2)
            open_ext_tab(ff.m, "popup.html")
            time.sleep(0.4)
            res = json.loads(ff.m.js(
                "const d=arguments[arguments.length-1], b=(window.wrappedJSObject||window).browser;"
                "b.storage.local.get(null).then(st=>d(JSON.stringify({"
                " storage: st,"
                " noticeVisible: !document.getElementById('v2Notice').hidden,"
                " reenableVisible: !document.getElementById('reenableBtn').hidden,"
                " clearVisible: !document.getElementById('clearListBtn').hidden"
                "})));",
                asynchronous=True,
            ))
            ok = (
                res["storage"].get("showV2Notice") is True
                and res["noticeVisible"] is True
                and res["reenableVisible"] is want_reenable
                and res["clearVisible"] is want_clear
            )
            check(failures, f"migration-{label}", ok, str(res))
        finally:
            ff.close()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--xpi", default="anti-flashbang.xpi", help="Path to built 2.0 XPI")
    ap.add_argument("--old-xpi", default=None, help="Optional 1.2.1 XPI for upgrade migration tests")
    ap.add_argument("--firefox", default=shutil.which("firefox") or "firefox")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )

    repo_root = Path(__file__).resolve().parent.parent
    xpi_path = Path(args.xpi).resolve()
    failures = run_static_checks(repo_root, xpi_path)
    if failures:
        for f in failures:
            LOG.error("%s", f)
    else:
        LOG.info("PASS  static-checks")

    srv, port = start_server()
    try:
        ff_ver = test_post_load_and_badges(args.firefox, xpi_path, port, failures)
        test_midload_and_bgtab(args.firefox, xpi_path, port, failures)
        test_nojs_ceiling(args.firefox, xpi_path, port, failures)
        if args.old_xpi and Path(args.old_xpi).is_file():
            test_migration(args.firefox, Path(args.old_xpi).resolve(), xpi_path, failures)
        else:
            LOG.info("SKIP  migration tests (--old-xpi not provided/present)")
    finally:
        srv.shutdown()

    LOG.info("Firefox version: %s | Failures: %d", ff_ver, len(failures))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
