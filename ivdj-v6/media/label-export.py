#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Copy existing media streams into a release file, with optional AI disclosure."""
import argparse
import datetime as dt
import json
import hashlib
from pathlib import Path
import subprocess

CONTAINERS = {".mp4", ".mov", ".mkv", ".mka", ".wav", ".flac"}


def disclosure(provenance):
    model, provider = (provenance.get(k) for k in ("model", "provider"))
    if any(not isinstance(v, str) or not v.strip() or len(v) > 128
           or any(not 32 <= ord(c) <= 126 for c in v) for v in (model, provider)):
        raise ValueError("provider and model must be non-empty printable ASCII strings (max 128)")
    created = provenance.get("created")
    if created is not None:
        if not isinstance(created, str) or not created.endswith("Z"):
            raise ValueError("invalid provenance timestamp")
        dt.datetime.fromisoformat(created)
    else:
        created = dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return {"AI_GENERATED": "true", "AI_MODEL": model.strip(), "AI_PROVIDER": provider.strip(), "CREATED": created}


def arguments(source, output, provenance=None):
    """Never transcode, contact a network service, or overwrite an existing file."""
    source, output = source.resolve(strict=True), output.resolve()
    if source == output or not source.is_file() or output.exists():
        raise ValueError("source must be a local file and output must be new")
    suffix = output.suffix.lower()
    source_suffix = source.suffix.lower()
    if suffix not in CONTAINERS or not (source_suffix == suffix or (source_suffix, suffix) == (".webm", ".mkv")):
        raise ValueError("use the same supported container, or remux browser WebM to MKV")
    argv = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-n",
            "-protocol_whitelist", "file", "-i", str(source), "-map", "0", "-c", "copy"]
    if provenance is not None:
        tags = disclosure(provenance)
        if suffix == ".wav":
            tags = {"comment": json.dumps(tags, separators=(",", ":"), ensure_ascii=True)}
        if suffix in {".mp4", ".mov"}:
            argv += ["-movflags", "use_metadata_tags"]
        for key, value in tags.items():
            argv.extend(["-metadata", f"{key}={value}"])
    return argv + [str(output)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--provenance", type=Path, help="JSON proxy response with a provenance object")
    args = parser.parse_args()
    provenance = None
    if args.provenance is not None:
        try:
            response = json.loads(args.provenance.read_text(encoding="utf-8"))
            expected = response.get("sourceSha256")
            if expected is not None:
                with args.input.open("rb") as file:
                    actual = hashlib.file_digest(file, "sha256").hexdigest()
                if actual != expected:
                    raise ValueError("KI-Beleg gehört nicht zur Quelldatei")
            provenance = response["provenance"]
            if not isinstance(provenance, dict):
                raise ValueError("expected a provenance object")
        except (OSError, KeyError, TypeError, ValueError) as exc:
            parser.error(f"invalid proxy metadata: {exc}")
    try:
        subprocess.run(arguments(args.input, args.output, provenance), check=True)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Export nicht abgeschlossen: {exc}\n")


if __name__ == "__main__":
    main()
