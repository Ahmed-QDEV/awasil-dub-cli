# wav2lip_io.py — copied next to Wav2Lip's inference.py by the tool (see src/pipeline/wav2lipPatch.js). Do not edit the copy by hand.
#
# Why: the original inference.py reads frames with OpenCV (the colour matrix depends on the OpenCV version and is not told to the encoder),
# writes the WHOLE picture through a lossy DIVX .avi, then re-encodes it again with default settings and no colour tags. That blurs/blocks the whole
# frame and can shift colours. Here the picture is decoded and encoded by ffmpeg with an explicit colour matrix/range taken from the clip itself,
# the result is encoded once at high quality with the clip's own colour tags, and the pasted mouth area is feathered instead of a hard rectangle.
#
# Settings come from environment variables: AWASIL_CRF (default 12), AWASIL_PRESET (default medium), AWASIL_FEATHER (1 = soft edge, 0 = none).
#
# v1.3.0 — TWO STAGES. Stage 1 is Wav2Lip itself (the slow network that draws the mouth); stage 2 is everything after it: the optional GFPGAN face enhancement,
# the soft blend and the encode. With AWASIL_STAGE1=<folder> set, blend() saves every face crop Wav2Lip drew (PNG, lossless) and its box, and Writer.release()
# writes boxes.json LAST — the file that says "stage 1 is complete". wav2lip_stage2.py (copied as awasil_stage2.py) then builds the result from those crops
# without running the network again, so changing the enhancement never repeats stage 1.
import json
import os
import subprocess
import tempfile

import cv2
import numpy as np

CRF = os.environ.get("AWASIL_CRF", "12")
PRESET = os.environ.get("AWASIL_PRESET", "medium")
FEATHER = os.environ.get("AWASIL_FEATHER", "1") != "0"
STAGE1 = os.environ.get("AWASIL_STAGE1")  # folder for the face crops of stage 1 (unset = no crops are saved)
_boxes = []  # the box of every crop saved so far, in frame order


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


def _ok(vf, src_args=None):
    """True when this ffmpeg accepts the filter chain (one tiny synthetic frame). Different ffmpeg builds reject different colour options."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=64x64:d=0.1,format=yuv420p", "-vf", vf, "-frames:v", "1", "-f", "null", "-"],
                       capture_output=True)
    return r.returncode == 0


def _first_working(candidates):
    """The first filter chain this ffmpeg accepts; the last (plainest) one when none passes, so the real error is shown by the real run."""
    for vf in candidates:
        if _ok(vf):
            return vf
    return candidates[-1]


class Reader:
    """Drop-in for the few cv2.VideoCapture calls inference.py makes: get(CAP_PROP_FPS), read(), release()."""

    def __init__(self, path):
        self.info = probe(path)
        i = self.info
        self.size = i["w"] * i["h"] * 3
        self.path = path
        # from the most exact (the clip's own colour matrix and range) to the plainest (ffmpeg's own defaults)
        vf = _first_working([
            "scale=in_color_matrix=%s:in_range=%s,format=bgr24" % (i["matrix"], i["range"]),
            "scale=in_range=%s,format=bgr24" % i["range"],
            "format=bgr24",
        ])
        self.err = tempfile.TemporaryFile()
        self.frames = 0
        self.proc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-i", path, "-an", "-vf", vf, "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
            stdout=subprocess.PIPE, stderr=self.err)

    def get(self, prop):
        return self.info["fps"]

    def read(self):
        raw = self.proc.stdout.read(self.size)
        if len(raw) < self.size:
            if self.frames == 0:  # nothing decoded at all: say why instead of letting Wav2Lip fail later with a division by zero
                self.proc.wait()
                self.err.seek(0)
                why = self.err.read().decode("utf-8", "replace").strip()
                raise RuntimeError("AWASIL: ffmpeg could not decode any picture from %s (exit %s): %s" % (self.path, self.proc.returncode, why or "no message"))
            return False, None
        self.frames += 1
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
        vf = _first_working([
            "scale=in_range=full:out_color_matrix=%s:out_range=%s:flags=accurate_rnd+full_chroma_int,format=yuv420p" % (i["matrix"], i["range"]),
            "scale=out_color_matrix=%s:out_range=%s,format=yuv420p" % (i["matrix"], i["range"]),
            "format=yuv420p",
        ])
        self.proc = subprocess.Popen(
            ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "%dx%d" % (w, h), "-r", repr(fps), "-i", "-", "-i", audio,
             "-map", "0:v:0", "-map", "1:a:0",
             "-vf", vf,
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
        _finish_stage1()


def _save_crop(mouth, box):
    """Stage 1: keeps the face crop Wav2Lip drew for this frame (lossless) and where it goes."""
    os.makedirs(STAGE1, exist_ok=True)
    cv2.imwrite(os.path.join(STAGE1, "%06d.png" % len(_boxes)), mouth)
    _boxes.append([int(v) for v in box])


def _finish_stage1():
    """Written LAST and atomically: its presence means every crop of this clip is on the disk."""
    if not STAGE1 or not _boxes:
        return
    tmp = os.path.join(STAGE1, "boxes.json.tmp")
    with open(tmp, "w") as f:
        json.dump({"frames": len(_boxes), "boxes": _boxes}, f)
    os.replace(tmp, os.path.join(STAGE1, "boxes.json"))


_masks = {}


_restorer = []


def _load_restorer():
    """GFPGAN face restoration (only when AWASIL_GFPGAN points at its weights). Any problem switches it off and the lip-sync goes on without it."""
    path = os.environ.get("AWASIL_GFPGAN")
    if not path:
        return None
    try:
        import torch
        from gfpgan.archs.gfpganv1_clean_arch import GFPGANv1Clean
        from basicsr.utils import img2tensor, tensor2img
        from torchvision.transforms.functional import normalize
        dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        net = GFPGANv1Clean(out_size=512, num_style_feat=512, channel_multiplier=2, decoder_load_path=None, fix_decoder=False,
                            num_mlp=8, input_is_latent=True, different_w=True, narrow=1, sft_half=True)
        sd = torch.load(path, map_location="cpu")
        net.load_state_dict(sd["params_ema"] if "params_ema" in sd else sd["params"], strict=True)
        net = net.to(dev).eval()
        weight = float(os.environ.get("AWASIL_GFPGAN_WEIGHT", "0.5"))
    except Exception as e:  # noqa: BLE001 — never stop the lip-sync because of the optional enhancement
        print("AWASIL: face enhancement is OFF (%s)" % e, flush=True)
        return None

    def run(img512):
        t = img2tensor(img512 / 255.0, bgr2rgb=True, float32=True)
        normalize(t, (0.5, 0.5, 0.5), (0.5, 0.5, 0.5), inplace=True)
        with torch.no_grad():
            out = net(t.unsqueeze(0).to(dev), return_rgb=False, weight=weight)[0]
        return tensor2img(out.squeeze(0), rgb2bgr=True, min_max=(-1, 1)).astype("uint8")
    print("AWASIL: face enhancement is ON (GFPGAN, weight %.2f)" % weight, flush=True)
    return run


def enhance(face):
    """Sharper face from GFPGAN, same size as the input; the input itself when the enhancement is off or fails."""
    if not _restorer:
        _restorer.append(_load_restorer())
    run = _restorer[0]
    if run is None:
        return face
    h, w = face.shape[:2]
    try:
        big = cv2.resize(face, (512, 512), interpolation=cv2.INTER_CUBIC)
        return cv2.resize(run(big), (w, h), interpolation=cv2.INTER_AREA)
    except Exception as e:  # noqa: BLE001
        print("AWASIL: one face could not be enhanced (%s)" % e, flush=True)
        return face


def blend(original, mouth, box=None):
    """The predicted face area over the original one, with a soft edge so no hard rectangle shows. `box` (y1, y2, x1, x2) is given by inference.py in stage 1: the crop is kept."""
    if STAGE1 and box is not None:
        _save_crop(mouth, box)
    mouth = enhance(mouth)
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
