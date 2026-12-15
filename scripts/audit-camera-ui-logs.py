#!/usr/bin/env python3
"""Read Camera.UI logs without changing production files."""
import argparse
import collections
import glob
import json
import os
import re

CAMERAS = {
    "25237d2a": "GYM-HEVC", "5715a9d4": "RECAMARA-HEVC",
    "af880e8a": "SALA-HEVC", "c0abed4c": "OFICINA-HEVC",
    "c47abc56": "JARDIN-HEVC", "ee06ecea": "NOOIE-HEVC",
    "ffd37848": "COCHERA-HEVC",
    "ec110a11": "TAPO-C120-H264", "4661fae4": "EZVIZ-PATIO-H264",
    "cba17b87": "WYZE-PATIO-H264",
    "5019a1a4": "RING-LAVANDERIA-H264", "f9922b88": "RING-COCINA-H264",
    "c39aa73d": "EZVIZ-VISITA-H264", "5b61c0dc": "TAPO-C402-H264",
}


def main():
    base = os.path.expanduser("~/Library/Application Support/camera.ui/camera.ui")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--logs", default=base + "/volume/camera.ui.log*")
    parser.add_argument("--package", default=base + "/plugins/@chrisalvir1/camera-ui-homekit-4k/package.json")
    parser.add_argument("--camera", help="Show the latest 40 events for an eight-character camera ID")
    args = parser.parse_args()
    try:
        with open(args.package, encoding="utf-8") as f:
            print("Running version:", json.load(f).get("version"))
    except (OSError, ValueError) as exc:
        print("Running version unavailable:", exc)

    events = []
    decoder = json.JSONDecoder()
    paths = sorted(glob.glob(args.logs))
    if not paths:
        parser.error("No matching log files")
    for path in paths:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                if "[HOMEKIT 4K" not in line:
                    continue
                start = line.find("{")
                if start < 0:
                    continue
                try:
                    data, _ = decoder.raw_decode(line[start:])
                except ValueError:
                    continue
                if not isinstance(data, dict):
                    continue
                cid = str(data.get("cameraId") or "")[:8]
                if not cid:
                    continue
                ts = str(data.get("timestamp") or "")
                if ts:
                    events.append((ts, cid, data))

    # ISO timestamps from the plugin are expected to use a consistent timezone.
    events.sort(key=lambda event: event[0])
    stats = collections.defaultdict(collections.Counter)
    last = collections.defaultdict(dict)
    opened = set()
    peak = 0
    for ts, cid, data in events:
        stage = data.get("stage", "")
        details = data.get("details") or {}
        if not isinstance(details, dict):
            details = {}
        counter = stats[cid]
        if stage == "visual-event":
            counter["vis"] += 1
            last[cid]["vis"] = ts
        elif stage == "motion-state":
            active = details.get("active")
            counter["m_T" if active else "m_F"] += 1
            last[cid]["mot"] = (ts, active)
        elif stage in ("motion-event-stale-release", "host-motion-stale-release"):
            counter[stage] += 1
        elif stage == "hds-stream-start":
            counter["hds_start"] += 1
            last[cid]["hds"] = ts
            opened.add(cid)
            peak = max(peak, len(opened))
        elif stage == "hds-stream-end":
            counter["hds_end"] += 1
            opened.discard(cid)
        elif stage == "buffer-upload":
            counter["up_" + str(details.get("command"))] += 1
        elif stage == "clip-uploaded":
            counter["clip_ok"] += 1
            last[cid]["clip"] = ts
        if data.get("severity") == "ERROR":
            counter["err_" + str(stage)] += 1
            last[cid]["err"] = (ts, stage, str(data.get("message") or "")[:80])

    print("max_simultaneous_HDS (estimated):", peak, "currently_open_HDS:", sorted(opened))
    for cid in sorted(set(CAMERAS) | set(stats)):
        print(f"{CAMERAS.get(cid, cid):18s} | {dict(stats[cid])}")
        if last[cid]:
            print("  ", dict(last[cid]))
    if args.camera:
        print("Recent events for", args.camera)
        selected = [(ts, data) for ts, cid, data in events
                    if cid == args.camera[:8] and data.get("stage") != "visual-event"
                    and "Repeated diagnostic" not in str(data.get("message") or "")]
        for ts, data in selected[-40:]:
            print(ts, data.get("stage"), data.get("severity"), str(data.get("message") or "")[:160])


if __name__ == "__main__":
    main()
