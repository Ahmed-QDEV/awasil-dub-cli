# A FAKE Seed-VC for the tests (never the real thing): copies --source to <output>/vc_<name>.wav and records how it was called.
# FAKE_VC_LOG = file that receives one JSON line per call; FAKE_VC_FAIL_NTH = "2,5" makes the 2nd and 5th call exit with an error.
import argparse, json, os, shutil, sys

ap = argparse.ArgumentParser()
for a in ["--source", "--target", "--output", "--diffusion-steps", "--length-adjust", "--inference-cfg-rate", "--fp16"]:
    ap.add_argument(a)
a = ap.parse_args()
log = os.environ.get("FAKE_VC_LOG")
n = 1
if log:
    n = (sum(1 for _ in open(log)) if os.path.exists(log) else 0) + 1
    with open(log, "a", encoding="utf-8") as f:
        f.write(json.dumps({"argv": sys.argv[1:], "cwd": os.getcwd(), "target_exists": os.path.exists(a.target), "source_exists": os.path.exists(a.source)}, ensure_ascii=False) + "\n")
if str(n) in os.environ.get("FAKE_VC_FAIL_NTH", "").split(","):
    sys.stderr.write("fake seed-vc: simulated failure\n")
    sys.exit(3)
os.makedirs(a.output, exist_ok=True)
dest = os.path.join(a.output, "vc_" + os.path.splitext(os.path.basename(a.source))[0] + "_to_ref.wav")
gain = float(os.environ.get("FAKE_VC_GAIN", "1"))
if gain == 1:
    shutil.copyfile(a.source, dest)
else:  # a recognisable change: the 16-bit samples scaled by `gain` (so a test can tell converted audio from the original)
    import wave, array
    with wave.open(a.source, "rb") as w:
        params, frames = w.getparams(), w.readframes(w.getnframes())
    samples = array.array("h", frames)
    for i in range(len(samples)):
        samples[i] = int(samples[i] * gain)
    with wave.open(dest, "wb") as o:
        o.setparams(params)
        o.writeframes(samples.tobytes())
