# SPDX-License-Identifier: MIT
"""Generated tiny fixtures. Strict mode also validates MKV/MKA with mkvinfo."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LABEL = ROOT / "media" / "label-export.py"
CODECS = {"mp4": "mpeg4", "mov": "mpeg4", "mkv": "ffv1",
          "mka": "flac", "wav": "pcm_s24le", "flac": "flac"}


def run(*args):
    return subprocess.run(list(map(str, args)), stdout=subprocess.PIPE, check=True).stdout


def probe(path):
    return json.loads(run("ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path))


def decoded(path, video):
    mode = ["-f", "rawvideo", "-pix_fmt", "yuv420p"] if video else ["-f", "s24le"]
    return hashlib.sha256(run("ffmpeg", "-v", "error", "-i", path, *mode, "-")).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--require-mkvinfo", action="store_true")
    args = parser.parse_args()
    mkvinfo = shutil.which("mkvinfo")
    if args.require_mkvinfo and not mkvinfo:
        raise SystemExit("mkvinfo fehlt; gate/ai-label bleibt offen")
    with tempfile.TemporaryDirectory() as temp:
        base = Path(temp)
        provenance = base / "proxy.json"
        provenance.write_text(json.dumps({"provenance": {"provider": "fixture-provider", "model": "fixture-model"}}))
        for extension, codec in CODECS.items():
            video = extension in {"mp4", "mov", "mkv"}
            infile, tagged, untagged = (base / f"{name}.{extension}" for name in ("original", "ai", "normal"))
            source = "color=c=blue:s=32x32:r=12" if video else "sine=frequency=220:sample_rate=44100"
            run("ffmpeg", "-v", "error", "-f", "lavfi", "-i", source, "-t", "0.50",
                "-threads", "1", "-c:v" if video else "-c:a", codec, infile)
            run(sys.executable, LABEL, infile, tagged, "--provenance", provenance)
            run(sys.executable, LABEL, infile, untagged)
            tagged_probe, plain_probe = probe(tagged), probe(untagged)
            assert tagged_probe["streams"][0]["codec_name"] == plain_probe["streams"][0]["codec_name"]
            assert decoded(infile, video) == decoded(tagged, video) == decoded(untagged, video)
            raw = tagged_probe["format"]["tags"]
            tags = json.loads(raw["comment"]) if extension == "wav" else {k.upper(): v for k, v in raw.items()}
            assert tags["AI_GENERATED"] == "true", tags
            assert tags["AI_MODEL"] == "fixture-model", tags
            assert tags["AI_PROVIDER"] == "fixture-provider", tags
            assert tags["CREATED"].endswith("Z"), tags
            plain = plain_probe["format"].get("tags", {})
            assert not any(k.upper().startswith("AI_") for k in plain)
            assert "AI_GENERATED" not in plain.get("comment", "")
            if extension in {"mkv", "mka"} and mkvinfo:
                dump = run(mkvinfo, "--all", tagged).decode()
                assert all(k in dump for k in ("AI_GENERATED", "AI_MODEL", "AI_PROVIDER", "CREATED", "fixture-model")), dump
            print(f"{extension}: AI disclosure, clean negative, and identical decoded streams confirmed")
        invalid = subprocess.run([sys.executable, LABEL, str(infile), str(infile)], capture_output=True)
        assert invalid.returncode != 0
    if not mkvinfo:
        print("mkvinfo unavailable; Matroska tags independently checked only with ffprobe")


if __name__ == "__main__":
    main()
