# wav2lip_io.py — copied next to Wav2Lip's inference.py by the tool (see src/pipeline/wav2lipPatch.js). Do not edit the copy by hand.
#
# Why: the original inference.py reads frames with OpenCV (the colour matrix depends on the OpenCV version and is not told to the encoder),
# writes the WHOLE picture through a lossy DIVX .avi, then re-encodes it again with default settings and no colour tags. That blurs/blocks the whole
# frame and can shift colours. Here the picture is decoded and encoded by ffmpeg with an explicit colour matrix/range taken from the clip itself,
# the result is encoded once at high quality with the clip's own colour tags, and the pasted mouth area is feathered instead of a hard rectangle.
#
# Settings come from environment variables: AWASIL_CRF (default 12), AWASIL_PRESET (default medium), AWASIL_FEATHER (1 = soft edge, 0 = none).
import json
import os
import subprocess

import cv2
import numpy as np

CRF = os.environ.get("AWASIL_CRF", "12")
PRESET = os.environ.get("AWASIL_PRESET", "medium")
FEATHER = os.environ.get("AWASIL_FEATHER", "1") != "0"


def probe(path):
    """Size, frame rate, colour matrix/range and the colour tags of the first video stream."""
    r = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height,avg_frame_rate,r_frame_rate,pix_fmt,color_space,color_primaries,color_transfer,color_range",
         "-of", "json", path],
        capture_output=True, text=True)
    s = json.loads(r.stdout)["streams"][0]
    num, _, den = (s.get("avg_frame_rate") or "0/0").partition("/")
    if not float(num or 0) or not float(den or 1):
        num, _, den = (s.get("r_frame_rate") or "25/1").partition("/")
    fps = float(num) / float(den or 1)
    h = int(s["height"])
    cs = s.get("color_space") or ""
    if cs == "bt709":
        matrix = "bt709"
    elif cs in ("smpte170m", "bt470bg", "smpte240m"):
        matrix = "bt601"
    elif cs.startswith("bt2020"):
        matrix = "bt2020"
    else:
        matrix = "bt709" if h >= 720 else "bt601"  # what players assume when the file says nothing
    full = s.get("color_range") == "pc" or (s.get("pix_fmt") or "").startswith("yuvj")
    default = {"bt709": ("bt709", "bt709", "bt709"), "bt601": ("smpte170m", "smpte170m", "smpte170m"), "bt2020": ("bt2020nc", "bt2020", "bt709")}[matrix]
    tags = [cs if cs not in ("", "unknown") else default[0],
            s.get("color_primaries") if s.get("color_primaries") not in (None, "", "unknown") else default[1],
            s.get("color_transfer") if s.get("color_transfer") not in (None, "", "unknown") else default[2]]
    return {"w": int(s["width"]), "h": h, "fps": fps, "matrix": matrix, "range": "pc" if full else "tv", "tags": tags}


class Reader:
    """Drop-in for the few cv2.VideoCapture calls inference.py makes: get(CAP_PROP_FPS), read(), release()."""

    def __init__(self, path):
        self.info = probe(path)
        i = self.info
        self.size = i["w"] * i["h"] * 3
        self.proc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-i", path, "-an",
             "-vf", "scale=in_color_matrix=%s:in_range=%s:out_color_matrix=rgb,format=bgr24" % (i["matrix"], i["range"]),
             "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
            stdout=subprocess.PIPE)

    def get(self, prop):
        return self.info["fps"]

    def read(self):
        raw = self.proc.stdout.read(self.size)
        if len(raw) < self.size:
            return False, None
        return True, np.frombuffer(raw, np.uint8).reshape(self.info["h"], self.info["w"], 3).copy()

    def release(self):
        try:
            self.proc.stdout.close()
            self.proc.kill()
        except Exception:
            pass


class Writer:
    """Replaces cv2.VideoWriter + the final ffmpeg call: frames go to ONE ffmpeg that also adds the audio and writes the finished file."""

    def __init__(self, outfile, audio, source, fps, w, h):
        i = probe(source) if os.path.isfile(source) else {"matrix": "bt709", "range": "tv", "tags": ["bt709", "bt709", "bt709"]}
        self.outfile = outfile
        self.proc = subprocess.Popen(
            ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "%dx%d" % (w, h), "-r", repr(fps), "-i", "-", "-i", audio,
             "-map", "0:v:0", "-map", "1:a:0",
             "-vf", "scale=in_range=full:out_color_matrix=%s:out_range=%s:flags=accurate_rnd+full_chroma_int,format=yuv420p" % (i["matrix"], i["range"]),
             "-c:v", "libx264", "-crf", CRF, "-preset", PRESET, "-pix_fmt", "yuv420p",
             "-colorspace", i["tags"][0], "-color_primaries", i["tags"][1], "-color_trc", i["tags"][2], "-color_range", i["range"],
             "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", outfile],
            stdin=subprocess.PIPE)

    def write(self, frame):
        self.proc.stdin.write(np.ascontiguousarray(frame, dtype=np.uint8).tobytes())

    def release(self):
        try:
            self.proc.stdin.close()
        except Exception:
            pass
        if self.proc.wait() != 0:
            raise RuntimeError("ffmpeg could not write " + self.outfile)


_masks = {}


def blend(original, mouth):
    """The predicted face area over the original one, with a soft edge so no hard rectangle shows."""
    if not FEATHER:
        return mouth
    h, w = mouth.shape[:2]
    m = _masks.get((h, w))
    if m is None:
        b = max(2, int(min(h, w) * 0.08))
        m = np.zeros((h, w), np.float32)
        m[b:h - b, b:w - b] = 1.0
        k = 2 * b + 1
        m = cv2.GaussianBlur(m, (k, k), 0)[:, :, None]
        _masks[(h, w)] = m
    return (mouth.astype(np.float32) * m + original.astype(np.float32) * (1.0 - m)).astype(np.uint8)
