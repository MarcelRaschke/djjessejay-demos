#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Fail-closed BSS Eval v4 gate on lawfully supplied stereo references and pinned ONNX."""
import argparse
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import re
import resource
import time

LABELS = ("drums", "bass", "other", "vocals")
RATE = 44_100
SEGMENT = 343_980
STEP = SEGMENT - SEGMENT // 4
OVERLAP = SEGMENT - STEP
MODEL_SIZE = 165_612_636
MODEL_SHA = "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"
MIN_SDR = dict(zip(LABELS, (2.0, 1.0, 0.0, 2.0)))
MIN_GAIN = 1.0  # dB above assigning the entire mixture to every stem
MAX_REFERENCE_DELTA = 1.5  # dB median SDR difference to PyTorch, each stem
MAX_DURATION_SECONDS = 1_200.0  # initial CPU acceptance budget, 5x real-time
MAX_PROCESS_RSS_MIB = 4096  # dedicated Linux CPU runner, not mobile


def verify(path, expected, size=None):
    if size is not None and path.stat().st_size != size:
        raise ValueError("Pinned ONNX size mismatch")
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"SHA-256 mismatch: {path.name}")


def local_path(base, row):
    p = (base / row["path"]).resolve()
    p.relative_to(base)
    if not re.fullmatch(r"[0-9a-f]{64}", row["sha256"]):
        raise ValueError(f"Missing pinned SHA-256 for {p.name}")
    verify(p, row["sha256"])
    return p


def read_tracks(base, rows):
    if len(rows) < 3 or len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Provide at least three distinct human-reviewed tracks")
    seen = set()
    for row in rows:
        if not row.get("licence") or not row.get("rights_evidence") or row.get("reusable_for_evaluation") is not True:
            raise ValueError(f"Missing evaluation rights record for {row['id']}")
        paths = {key: local_path(base, row["files"][key]) for key in ("mix", *LABELS)}
        mix_hash = row["files"]["mix"]["sha256"]
        if mix_hash in seen:
            raise ValueError("A duplicate mixture does not count as another track")
        seen.add(mix_hash)
        yield row["id"], paths


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--fixtures", type=Path, required=True, help="Private manifest next to approved references")
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    verify(args.model, MODEL_SHA, MODEL_SIZE)  # verify before native parsing
    config = json.loads(args.fixtures.read_text())
    base = args.fixtures.resolve().parent
    tracks = list(read_tracks(base, config["tracks"]))
    four_minute = local_path(base, config["performance"])
    checkpoint = local_path(base, config["pytorch_reference"])
    if checkpoint.name != "955717e8-8726e21a.th" or not config["pytorch_reference"]["sha256"].startswith("8726e21a"):
        raise ValueError("Pin the official HT-Demucs PyTorch checkpoint in the private manifest")

    import museval
    import numpy as np
    import onnxruntime as ort
    import soundfile as sf
    import torch
    from demucs.pretrained import get_model

    if version("demucs") != "4.0.1":
        raise ValueError("PyTorch reference requires demucs==4.0.1")
    torch.set_num_threads(1)
    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(args.model), sess_options=options, providers=["CPUExecutionProvider"])
    if [i.name for i in session.get_inputs()] != ["mix"] or [o.name for o in session.get_outputs()] != ["stems"]:
        raise ValueError("Pinned model interface differs")
    reference = get_model("955717e8", repo=checkpoint.parent).cpu().eval()
    if list(reference.sources) != list(LABELS) or int(reference.samplerate) != RATE:
        raise ValueError("Unexpected PyTorch reference source order or sample rate")

    def read(p):
        data, sr = sf.read(p, dtype="float32", always_2d=True)
        if sr != RATE or data.shape[1] != 2 or not np.isfinite(data).all():
            raise ValueError(f"Require finite 44100 Hz stereo: {p.name}")
        return data.T.copy()

    def infer_onnx(batch):
        return session.run(["stems"], {"mix": batch})[0]

    @torch.no_grad()
    def infer_reference(batch):
        return reference(torch.from_numpy(batch)).numpy()

    def stitch(mix, infer):
        length = mix.shape[-1]
        if not 0 < length <= 240 * RATE:
            raise ValueError("Only 0–240 second fixtures")
        target = np.zeros((4, 2, length), dtype=np.float32)
        starts = list(range(0, max(1, length - SEGMENT + STEP), STEP))
        for index, start in enumerate(starts):
            count = min(SEGMENT, length - start)
            block = np.zeros((1, 2, SEGMENT), dtype=np.float32)
            block[0, :, :count] = mix[:, start:start+count]
            result = infer(block)
            if result.shape != (1, 4, 2, SEGMENT) or not np.isfinite(result).all():
                raise ValueError(f"Unexpected model output: {result.shape}")
            t = np.arange(count)
            weight = np.ones(count, dtype=np.float32)
            if index:
                weight = np.minimum(weight, (t + 1) / (OVERLAP + 1))
            if index + 1 < len(starts):
                weight = np.minimum(weight, (SEGMENT - t) / (OVERLAP + 1))
            target[:, :, start:start+count] += result[0, :, :, :count] * weight
        return target

    def sdr(stems, estimates):
        # museval's BSS Eval v4 time-invariant matching filter; no source permutation.
        frames, *_ = museval.evaluate(stems.transpose(0, 2, 1), estimates.transpose(0, 2, 1),
                                      win=RATE, hop=RATE, mode="v4")
        med = np.nanmedian(frames, axis=1)
        if med.shape != (4,) or not np.isfinite(med).all():
            raise ValueError("BSS Eval returned non-finite scores")
        return med

    per_track = {}
    for identity, paths in tracks:
        mix = read(paths["mix"])
        if not 8 * RATE <= mix.shape[-1] <= 30 * RATE:
            raise ValueError("Use 8–30 second aligned quality fixtures")
        truth = np.stack([read(paths[name]) for name in LABELS])
        if truth.shape != (4, 2, mix.shape[-1]) or np.min(np.sqrt(np.mean(truth ** 2, axis=(1, 2)))) < 1e-4:
            raise ValueError("Reference stems must align and be audibly present")
        residual = float(np.linalg.norm(mix - truth.sum(axis=0)) / max(np.linalg.norm(mix), 1e-9))
        if residual > 0.01:
            raise ValueError(f"{identity}: mixture must equal the provided stems within 1%; residual={residual:.3g}")
        scores = {"onnx": sdr(truth, stitch(mix, infer_onnx)),
                  "pytorch": sdr(truth, stitch(mix, infer_reference)),
                  "mix_baseline": sdr(truth, np.repeat(mix[None], 4, axis=0))}
        per_track[identity] = {method: dict(zip(LABELS, map(float, values))) for method, values in scores.items()}

    sample = read(four_minute)
    if sample.shape[-1] != 240 * RATE or float(np.std(sample)) < 1e-4:
        raise ValueError("Performance fixture must be exactly four minutes of non-silent stereo")
    start = time.monotonic()
    result = stitch(sample, infer_onnx)
    elapsed = time.monotonic() - start
    if result.shape != (4, 2, 240 * RATE):
        raise ValueError("Four-minute inference truncated output")
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    metrics = {}
    for stem in LABELS:
        obs = np.array([[x[method][stem] for method in ("onnx", "pytorch", "mix_baseline")] for x in per_track.values()])
        sdr_p50 = float(np.median(obs[:, 0]))
        gain_p50 = float(np.median(obs[:, 0] - obs[:, 2]))
        delta = float(np.max(np.abs(obs[:, 0] - obs[:, 1])))
        metrics[stem] = {"sdr_p50_db": sdr_p50, "gain_p50_db": gain_p50, "reference_delta_max_db": delta,
                         "pass": sdr_p50 >= MIN_SDR[stem] and gain_p50 >= MIN_GAIN and delta <= MAX_REFERENCE_DELTA}
    passed = all(x["pass"] for x in metrics.values()) and elapsed <= MAX_DURATION_SECONDS and rss <= MAX_PROCESS_RSS_MIB
    args.report.write_text(json.dumps({
        "passed": passed, "platform": "Linux native CPU, not browser/mobile performance",
        "model_sha256": MODEL_SHA, "reference_sha256": config["pytorch_reference"]["sha256"],
        "track_scores": per_track, "stems": metrics,
        "elapsed_seconds": elapsed, "process_peak_rss_mib": rss,
        "max_elapsed_seconds": MAX_DURATION_SECONDS, "max_process_rss_mib": MAX_PROCESS_RSS_MIB,
        "versions": {pkg: version(pkg) for pkg in ("demucs", "onnxruntime", "torch", "museval", "soundfile", "numpy")},
    }, indent=2, allow_nan=False) + "\n")
    raise SystemExit(0 if passed else 1)


if __name__ == "__main__":
    main()
