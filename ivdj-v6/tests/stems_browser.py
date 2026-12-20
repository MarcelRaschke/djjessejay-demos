# SPDX-License-Identifier: MIT
"""Local v6 entry point smoke and optional real-model trial. No SDR claim."""
import argparse
from array import array
from functools import partial
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading
import time
from urllib.parse import urlsplit
import wave
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FRAME_COUNT = int(8.1 * 44100)


def fixture(path):
    samples = array("h")
    for i in range(FRAME_COUNT):
        seconds = i / 44100
        kick = 0.3 * math.sin(math.tau * 52 * seconds) * math.exp(-38 * (seconds % .48))
        bass = .12 * math.sin(math.tau * 110 * seconds)
        lead = .15 * math.sin(math.tau * 440 * seconds)
        samples.extend((int(32767 * (kick + bass + lead)), int(32767 * (kick + bass + .7 * lead))))
    with wave.open(str(path), "wb") as file:
        file.setparams((2, 2, 44100, FRAME_COUNT, "NONE", "not compressed"))
        file.writeframes(samples.tobytes())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", action="store_true")
    parser.add_argument("--use-env-proxy", action="store_true")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=ROOT))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    proxy = {"server": os.environ["HTTPS_PROXY"], "bypass": "127.0.0.1,localhost"} if args.use_env_proxy else None
    with TemporaryDirectory() as tmp, sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("IVDJ_CHROMIUM"), args=["--no-sandbox"], proxy=proxy)
        page = browser.new_page(accept_downloads=True, ignore_https_errors=args.use_env_proxy)
        seen = []
        page.on("request", lambda request: seen.append(request.url))
        page.goto(origin + "/ivdj-v6/", wait_until="networkidle")
        run = page.locator("#real-stem-run")
        picker = page.locator("#real-stem-file")
        status = page.locator("#real-stem-status")
        expect(run).to_be_disabled()
        assert all(urlsplit(u).netloc == urlsplit(origin).netloc for u in seen if u.startswith("http")), seen
        page.on("worker", lambda worker: print("worker ready:", worker.url, flush=True))
        picker.set_input_files({"name": "broken.wav", "mimeType": "audio/wav", "buffer": b"not audio"})
        expect(run).to_be_enabled()
        run.evaluate("(el) => el.click()")
        expect(status).to_contain_text("nicht als Audio gelesen")
        expect(run).to_be_enabled()
        page.locator("#real-stem-load").evaluate("""el => {
          el.click();
          const cancel = document.getElementById('real-stem-cancel');
          if (cancel.hidden) throw new Error('cancel should be visible');
          cancel.click();
        }""")
        expect(status).to_contain_text("Abgebrochen")
        assert page.locator("#real-stem-results a").count() == 0
        print("v6 entry point: no startup network outside origin; invalid file and cancel handled", flush=True)
        if args.model:
            path = Path(tmp) / "reference-8s.wav"
            fixture(path)
            picker.set_input_files(str(path))
            started = time.monotonic()
            run.evaluate("(el) => el.click()")
            page.wait_for_function("""() => {
              const s = document.getElementById('real-stem-status').textContent;
              return s.startsWith('Vier Stems bereit') || /fehlgeschlagen|Zeitlimit|Worker wurde beendet/.test(s);
            }""", timeout=310_000)
            assert "Vier Stems bereit" in status.text_content(), status.text_content()
            elapsed = time.monotonic() - started
            hashes = set()
            for idx, link in enumerate(page.locator("#real-stem-results a").all()):
                with page.expect_download() as event:
                    link.evaluate("(el) => el.click()")
                out = Path(tmp) / f"{idx}.wav"
                event.value.save_as(out)
                with wave.open(str(out), "rb") as file:
                    assert file.getparams()[:4] == (2, 3, 44100, FRAME_COUNT), file.getparams()
                    pcm = file.readframes(FRAME_COUNT)
                assert any(pcm)
                hashes.add(hashlib.sha256(pcm).digest())
                ffprobe = subprocess.check_output(["ffprobe", "-v", "error", "-show_format", "-of", "json", out])
                tag = json.loads(json.loads(ffprobe)["format"]["tags"]["comment"])
                assert tag["AI_PROVIDER"] == "local" and "HT-Demucs" in tag["AI_MODEL"], tag
            assert len(hashes) == 4
            print(f"v6 real model: eight seconds, two segments, four distinct tagged WAVs, {elapsed:.1f}s", flush=True)
        browser.close()
    server.shutdown()


if __name__ == "__main__":
    main()
