# wav2lip_stage2.py — copied next to Wav2Lip's inference.py as awasil_stage2.py by the tool (see src/pipeline/wav2lipPatch.js). Do not edit the copy by hand.
#
# Stage 2 of the Wav2Lip lip-sync: the face crops that stage 1 saved (awasil_io.py: AWASIL_STAGE1) are put back into the clip's own frames — with the optional
# GFPGAN face enhancement and the soft edge of awasil_io.blend() — and encoded once, with the clip's own colour tags and the audio. The slow network of stage 1
# is not run again, so turning the enhancement on, off or to another level costs only this stage.
#
#   python awasil_stage2.py --face clip.mp4 --audio clip_audio.mp3 --outfile result.mp4 --stage1 <folder of stage 1>
import argparse
import json
import os
import sys

import cv2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("AWASIL_STAGE1", None)  # stage 2 never saves crops
import awasil_io  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--face", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--outfile", required=True)
    ap.add_argument("--stage1", required=True)
    a = ap.parse_args()
    with open(os.path.join(a.stage1, "boxes.json")) as f:
        boxes = json.load(f)["boxes"]
    reader = awasil_io.Reader(a.face)
    out = awasil_io.Writer(a.outfile, a.audio, a.face, reader.get(None), reader.info["w"], reader.info["h"])
    try:
        for i, (y1, y2, x1, x2) in enumerate(boxes):
            ok, frame = reader.read()
            if not ok:
                break
            crop = cv2.imread(os.path.join(a.stage1, "%06d.png" % i))
            if crop is None:
                raise RuntimeError("AWASIL: the saved face picture %d is missing — stage 1 has to be run again" % i)
            frame[y1:y2, x1:x2] = awasil_io.blend(frame[y1:y2, x1:x2], crop)
            out.write(frame)
    finally:
        reader.release()
    out.release()


if __name__ == "__main__":
    main()
