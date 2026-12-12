"""Normalise the source site's audio into R2-ready files plus a manifest.

    python3 -I scripts/library/build-audio.py MIRROR_DIR MEDIA_OUT_DIR

MIRROR_DIR is the raw islamicbooks.info crawl (has manifest.jsonl, files/).
MEDIA_OUT_DIR mirrors R2 keys one to one: <out>/<key>.

- MP3 is copied byte for byte. Re-encoding recitation to save space is not
  this script's call.
- RealAudio (.rm, and .ram files that are really RealMedia containers) and WMA
  cannot play in any current browser, so they become AAC in .m4a.
- .ram files that are only a pointer to another host are skipped and listed:
  those hosts are gone and the audio was never on islamicbooks.info.

Writes src/data/library-audio.json, keyed by source URL, which the text
converter reads to attach audio to sections.
"""
import json, os, re, shutil, subprocess, sys, urllib.parse

mirror, out = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
manifest_path = os.path.join(here, "..", "..", "src", "data", "library-audio.json")

rows = [json.loads(l) for l in open(os.path.join(mirror, "manifest.jsonl")) if l.strip()]
audio = [r for r in rows if r["status"] == 200 and re.search(r"\.(mp3|rm|ram|wma)$", r["url"], re.I)]


def slug(s):
    s = urllib.parse.unquote(s).lower().replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def probe(path):
    p = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", path],
        capture_output=True, text=True,
    )
    try:
        return float(json.loads(p.stdout)["format"]["duration"])
    except Exception:
        return None


# Commercial music by the singer Aziz Ali, hosted on the source site's Arabic
# articles pages. Not the author's work and not ours to republish; excluded
# by the school's decision (2026-12-12).
EXCLUDE = re.compile(r"/H-24-Arabic/Aziz-Ali-", re.I)

result, skipped = {}, []
for r in sorted(audio, key=lambda r: r["url"]):
    if EXCLUDE.search(r["url"]):
        skipped.append({"url": r["url"], "reason": "excluded: commercial music (Aziz Ali)"})
        continue
    src = os.path.join(mirror, r["file"])
    parts = urllib.parse.urlsplit(r["url"]).path.strip("/").split("/")
    folder, name = slug(parts[0]), parts[-1]
    stem, ext = os.path.splitext(name)
    ext = ext.lower()
    head = open(src, "rb").read(4)
    if ext == ".ram" and head != b".RMF":
        skipped.append({"url": r["url"], "reason": "pointer to external host: " + open(src, errors="replace").read().strip()[:120]})
        continue
    if ext == ".mp3":
        key, mime = f"audio/{folder}/{slug(stem)}.mp3", "audio/mpeg"
        dst = os.path.join(out, key)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(src, dst)
    else:
        key, mime = f"audio/{folder}/{slug(stem)}.m4a", "audio/mp4"
        dst = os.path.join(out, key)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        p = subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", src, "-vn", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", dst],
            capture_output=True, text=True,
        )
        if p.returncode != 0 or not os.path.exists(dst):
            skipped.append({"url": r["url"], "reason": "transcode failed: " + p.stderr.strip()[-200:]})
            continue
    dur = probe(dst)
    if not dur:
        skipped.append({"url": r["url"], "reason": "no readable duration after processing"})
        os.remove(dst)
        continue
    result[r["url"]] = {"key": key, "mime": mime, "durationSec": round(dur, 1), "bytes": os.path.getsize(dst), "sourceName": urllib.parse.unquote(name)}

with open(manifest_path, "w") as f:
    json.dump({"audio": result, "skipped": skipped}, f, indent=2, ensure_ascii=False)
    f.write("\n")
print(f"{len(result)} audio files ready, {len(skipped)} skipped")
for s in skipped:
    print("  skipped", s["url"], "-", s["reason"])
