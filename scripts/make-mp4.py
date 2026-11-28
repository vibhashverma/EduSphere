"""Converts the Playwright WebM recording to H.264 MP4 using the ffmpeg binary bundled with imageio-ffmpeg (pip install imageio-ffmpeg)."""
import glob
import pathlib
import re
import subprocess
import sys

import imageio_ffmpeg

ROOT = pathlib.Path(__file__).resolve().parent.parent
raw = sorted(glob.glob(str(ROOT / "videos/final-demo/raw/*.webm")), key=lambda p: pathlib.Path(p).stat().st_mtime)
if not raw:
    sys.exit("no raw recording found; run: node scripts/record-demo.mjs")
src, dst = raw[-1], ROOT / "videos/final-demo/EduSphere_Project_Demo.mp4"
ff = imageio_ffmpeg.get_ffmpeg_exe()
p = subprocess.run([ff, "-y", "-i", src, "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(dst)], capture_output=True, text=True)
if p.returncode != 0:
    sys.exit(p.stderr[-1500:])
probe = subprocess.run([ff, "-i", str(dst)], capture_output=True, text=True).stderr
dur = re.search(r"Duration: (\d+):(\d+):([\d.]+)", probe)
size = dst.stat().st_size / 1e6
print(f"wrote {dst} ({size:.1f} MB)  duration {dur.group(1)}:{dur.group(2)}:{dur.group(3)}")
print(re.search(r"Video: [^\n]+", probe).group(0))
