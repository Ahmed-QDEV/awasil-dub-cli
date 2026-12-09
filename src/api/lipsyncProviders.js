// Batch v0.11.0: new.
// lipsyncProviders.js — services that can re-draw the mouth of a VIDEO CLIP to match new audio (video + audio → video).
//
// What was checked (2026-11-29, the services' own documentation — NOT run against the real services):
//   • ElevenLabs: the models for "dub an existing video with new audio" (Sync 3, Sync Lipsync 2 Pro, Veed Lipsync, Veed Lipsync 2.0) are listed for the
//     ElevenLabs APP; the public Image & Video API lists 7 video models and none of them is video-to-video lip-sync (the one lip-sync model, Creatify
//     Aurora, animates a STILL IMAGE; the Seedance models draw a new video). There is no endpoint that lists video models. So there is no API route
//     to build on: ElevenLabs is offered as a documented MANUAL route (the exported clips work there unchanged).
//   • HeyGen has a Lip Sync API: POST /v3/lipsyncs takes a video and an audio (each by url or by asset_id from POST /v3/assets), mode "speed" | "precision";
//     GET /v3/lipsyncs/{id} gives status pending | running | completed | failed and video_url. No list of models, no price estimate endpoint, no clip-length
//     limit documented. HeyGen's own pages DISAGREE on the price (see HEYGEN_RATES) — the tool shows the estimate as an estimate and says so.
//   • Sync Labs (sync.so — the maker of the Sync models) has a direct API: GET /v2/models (which models exist), POST /v2/generations/estimate
//     (price + whether the plan allows the duration), POST /v2/generate (multipart: the video file + the audio file), GET /v2/generate/{id} (polling).
// Every provider is { label, keyName, api, … }; those with `api: true` implement listModels / estimate / submit / poll / download.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { request } from "./http.js";
import { AppError } from "../utils/AppError.js";

const sha = (buf) => crypto.createHash("sha1").update(buf).digest("hex");
const json = (r, label) => {
  try { return JSON.parse(r.text()); } catch { throw new AppError(`${label}: the reply was not valid JSON.`, "API_BAD_REPLY"); }
};
const baseOf = (s) => String(s.lipsyncBaseUrl || "https://api.sync.so").replace(/\/+$/, "");

/** Sync Labs' documented model names (create-generation page). Used ONLY when the service cannot be asked. react-1 (emotion editing) is left out. */
export const SYNC_FALLBACK_MODELS = [
  { id: "sync-3", name: "sync-3", description: "newest (documented)" },
  { id: "lipsync-2", name: "lipsync-2", description: "documented" },
  { id: "lipsync-2-pro", name: "lipsync-2-pro", description: "documented" },
];

/** Sync's generation states → ours. */
export function mapSyncStatus(s) {
  switch (String(s || "").toUpperCase()) {
    case "COMPLETED": return "completed";
    case "FAILED": case "REJECTED": return "failed";
    case "NO_OP": return "noop"; // finished but changed nothing (e.g. no face found)
    case "PROCESSING": return "processing";
    default: return "pending";
  }
}

/** HeyGen: per-second rates from its developer pricing page (Speed $0.0333/s ≈ $2.00/min, Precision $0.0667/s ≈ $4.00/min). HeyGen's marketing page says $0.84 / $1.74 per minute
 *  and a help article $0.81 / $1.50 — so the tool never presents this as the price, only as an estimate to be checked on the account. */
export const HEYGEN_RATES = { speed: 0.0333, precision: 0.0667 };
export const HEYGEN_MODES = [
  { id: "speed", name: "speed", description: "cheaper (documented)" },
  { id: "precision", name: "precision", description: "higher accuracy, double the rate (documented)" },
];
const HEYGEN_BASE = (s) => String(s.heygenBaseUrl || "https://api.heygen.com").replace(/\/+$/, "");
const SYNC_DIRECT_LIMIT = 20 * 1024 * 1024; // "Only files below 20MB are supported" for the multipart form
const HEYGEN_ASSET_LIMIT = 32 * 1024 * 1024; // POST /v3/assets is capped at 32 MB; larger files use the direct upload

export function mapHeygenStatus(s) {
  switch (String(s || "").toLowerCase()) {
    case "completed": return "completed";
    case "failed": return "failed";
    case "running": return "processing";
    default: return "pending";
  }
}

export const LIPSYNC_PROVIDERS = {
  syncso: {
    label: "Sync Labs (sync.so)",
    keyName: "syncso",
    api: true,
    modelsFromService: true,
    pollMs: 10_000, // the service recommends polling every 10 seconds
    directLimit: SYNC_DIRECT_LIMIT,
    note: "automatic: sends each clip, waits, downloads the result. Asks the service which models exist and what it would cost.",

    /** Ask the service which models exist. @returns {{id:string,name:string,type?:string,version?:string,description?:string}[]} */
    async listModels({ key, settings }) {
      const r = await request(`${baseOf(settings)}/v2/models`, { method: "GET", headers: { "x-api-key": key }, label: "Sync Labs (models)" });
      const j = json(r, "Sync Labs (models)");
      const list = Array.isArray(j) ? j : j.models || j.data || [];
      return list.filter((m) => m && (m.name || m.id)).map((m) => ({ id: String(m.id ?? m.name), name: String(m.name ?? m.id), type: m.type, version: m.version, description: m.description }));
    },

    /** The service's own price estimate. null when it declines (422 cost_estimate_unavailable) — never blocks. */
    async estimate({ key, settings, model, duration, fps }) {
      let r;
      try {
        r = await request(`${baseOf(settings)}/v2/generations/estimate`, {
          method: "POST", headers: { "x-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify({ model, duration, ...(fps ? { fps } : {}) }), label: "Sync Labs (estimate)",
        });
      } catch (e) {
        if (e.status === 422 || e.status === 404) return null;
        throw e;
      }
      const j = json(r, "Sync Labs (estimate)");
      const d = j.durationCheck || {};
      return {
        usd: Number.isFinite(j.estimatedGenerationCost) ? j.estimatedGenerationCost : null,
        credits: Number.isFinite(j.estimatedCredits) ? j.estimatedCredits : null,
        allowed: d.allowed === undefined ? null : Boolean(d.allowed),
        limit: d.limit ?? null,
        requiredPlan: d.requiredPlanType ?? null,
      };
    },

    /**
     * Sends ONE clip: the video file and the audio file as multipart fields, plus the model name.
     * The Idempotency-Key is derived from the model and the two files' content, so a retry (or a run that was interrupted) can never be billed twice.
     * @returns {{id:string, replayed:boolean}}
     */
    async submit({ key, settings, model, videoFile, audioFile }) {
      const v = fs.readFileSync(videoFile);
      const a = fs.readFileSync(audioFile);
      if (v.length >= SYNC_DIRECT_LIMIT || a.length >= SYNC_DIRECT_LIMIT) throw new AppError(`Sync Labs (send): ${path.basename(videoFile)} is ${(v.length / 1048576).toFixed(0)} MB — direct upload is limited to 20 MB. Set a shorter "lipsyncMaxSegSec" in settings.json and cut the clips again.`, "TOO_LARGE");
      const form = new FormData();
      form.append("video", new Blob([v], { type: "video/mp4" }), path.basename(videoFile));
      form.append("audio", new Blob([a], { type: "audio/mpeg" }), path.basename(audioFile));
      form.append("model", model);
      const idem = sha(Buffer.concat([Buffer.from(`${model}|`), Buffer.from(sha(v)), Buffer.from(sha(a))])).slice(0, 40);
      const r = await request(`${baseOf(settings)}/v2/generate`, { method: "POST", headers: { "x-api-key": key, "Idempotency-Key": idem }, body: form, label: "Sync Labs (send)" });
      const j = json(r, "Sync Labs (send)");
      if (!j.id) throw new AppError("Sync Labs (send): the reply has no generation id.", "API_BAD_REPLY");
      return { id: String(j.id), replayed: r.headers.get("idempotency-replayed") === "true" };
    },

    /** @returns {{status:"pending"|"processing"|"completed"|"failed"|"noop", url?:string, duration?:number, error?:string}} */
    async poll({ key, settings, id }) {
      const r = await request(`${baseOf(settings)}/v2/generate/${encodeURIComponent(id)}`, { method: "GET", headers: { "x-api-key": key }, label: "Sync Labs (status)" });
      const j = json(r, "Sync Labs (status)");
      const status = mapSyncStatus(j.status);
      return { status, url: j.outputUrl || undefined, duration: Number.isFinite(j.outputDuration) ? j.outputDuration : undefined, error: j.error || j.errorCode || undefined };
    },

    /** The result file comes from a signed address: no key is sent to it. */
    async download({ url, dest }) {
      const r = await request(url, { method: "GET", label: "Sync Labs (download)" });
      if (!r.buffer.length) throw new AppError("Sync Labs (download): the file is empty.", "API_BAD_REPLY");
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, r.buffer);
    },
  },

  heygen: {
    label: "HeyGen (heygen.com)",
    keyName: "heygen",
    api: true,
    modelsFromService: false,
    pollMs: 10_000,
    directLimit: Infinity, // clips above 32 MB use HeyGen's direct upload
    note: "automatic: pay-as-you-go API credits (no subscription); modes speed / precision. It has no price endpoint: the tool shows an estimate from its published rates",

    /** HeyGen has no endpoint that lists lip-sync modes: these two are the documented ones. */
    async listModels() { return HEYGEN_MODES; },

    /** No estimate endpoint exists: the published per-second rate × the seconds. Marked as an estimate by the caller (`source: "published rates"`). */
    async estimate({ model, duration }) {
      const rate = HEYGEN_RATES[model];
      if (!rate) return null;
      return { usd: Math.round(rate * duration * 100) / 100, credits: null, allowed: null, limit: null, requiredPlan: null, source: "published rates" };
    },

    /** Uploads the two files as assets (≤ 32 MB: one multipart request; larger: the direct upload), then creates the lip-sync. @returns {{id:string, replayed:boolean}} */
    async submit({ key, settings, model, videoFile, audioFile }) {
      const base = HEYGEN_BASE(settings);
      const auth = { "X-Api-Key": key };
      const upload = async (file, mime) => {
        const buf = fs.readFileSync(file);
        if (buf.length <= HEYGEN_ASSET_LIMIT) {
          const form = new FormData();
          form.append("file", new Blob([buf], { type: mime }), path.basename(file));
          const j = json(await request(`${base}/v3/assets`, { method: "POST", headers: auth, body: form, label: "HeyGen (upload)" }), "HeyGen (upload)");
          const id = (j.data ?? j).asset_id;
          if (!id) throw new AppError("HeyGen (upload): the reply has no asset_id.", "API_BAD_REPLY");
          return id;
        }
        // larger than 32 MB: ask for a presigned address, PUT the bytes there, finish
        const init = json(await request(`${base}/v3/assets/direct-uploads`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ filename: path.basename(file), content_type: mime, size_bytes: buf.length }), label: "HeyGen (upload)" }), "HeyGen (upload)");
        const d = init.data ?? init;
        if (!d.asset_id || !d.upload_url) throw new AppError("HeyGen (upload): the reply has no asset_id / upload_url.", "API_BAD_REPLY");
        await request(d.upload_url, { method: "PUT", headers: d.upload_headers || { "Content-Type": mime }, body: buf, label: "HeyGen (upload)" });
        await request(`${base}/v3/assets/${encodeURIComponent(d.asset_id)}/complete`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: "{}", label: "HeyGen (upload)" });
        return d.asset_id;
      };
      const [videoId, audioId] = [await upload(videoFile, "video/mp4"), await upload(audioFile, "audio/mpeg")];
      const idem = sha(Buffer.from(`${model}|${sha(fs.readFileSync(videoFile))}|${sha(fs.readFileSync(audioFile))}`)).slice(0, 40);
      const r = await request(`${base}/v3/lipsyncs`, {
        method: "POST", headers: { ...auth, "Content-Type": "application/json", "Idempotency-Key": idem },
        body: JSON.stringify({ video: { type: "asset_id", asset_id: videoId }, audio: { type: "asset_id", asset_id: audioId }, mode: model }), label: "HeyGen (send)",
      });
      const id = (json(r, "HeyGen (send)").data ?? {}).lipsync_id;
      if (!id) throw new AppError("HeyGen (send): the reply has no lipsync_id.", "API_BAD_REPLY");
      return { id: String(id), replayed: false };
    },

    async poll({ key, settings, id }) {
      const r = await request(`${HEYGEN_BASE(settings)}/v3/lipsyncs/${encodeURIComponent(id)}`, { method: "GET", headers: { "X-Api-Key": key }, label: "HeyGen (status)" });
      const j = json(r, "HeyGen (status)");
      const d = j.data ?? j;
      return { status: mapHeygenStatus(d.status), url: d.video_url || undefined, duration: Number.isFinite(d.duration) ? d.duration : undefined, error: d.failure_message || undefined };
    },

    async download({ url, dest }) {
      const r = await request(url, { method: "GET", label: "HeyGen (download)" });
      if (!r.buffer.length) throw new AppError("HeyGen (download): the file is empty.", "API_BAD_REPLY");
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, r.buffer);
    },
  },

  wav2lip: {
    label: "Wav2Lip (free, open source — runs on your computer or Kaggle)",
    keyName: "wav2lip",
    api: false,
    note: "no key and no server: a helper script (run_wav2lip.py, written next to the clips) runs Wav2Lip's inference.py over every clip",
    manual: [
      "Get Wav2Lip: git clone https://github.com/Rudrabha/Wav2Lip  and install its requirements (Python 3.6-era pins: on a new Python use a separate environment — see its README). Download its checkpoint wav2lip_gan.pth (link in its README) into Wav2Lip/checkpoints/.",
      "Wav2Lip needs a graphics card (GPU) to be practical; on a computer without one it is very slow. Kaggle/Colab give a free GPU: upload the lipsync folder and Wav2Lip there.",
      "In the lipsync folder run:  python run_wav2lip.py PATH_TO_Wav2Lip   (add  --resize 2  to go faster at lower quality). Try it on a few clips first: delete the rest or stop with Ctrl+C — finished clips are kept and skipped next time.",
      "Clips where no face is found are reported and keep their original picture. Then menu 4 → “Put the lip-synced clips back”.",
      "Known: Wav2Lip redraws a small mouth region at low resolution, so on HD video the mouth can look soft; its licence limits commercial use. Not tested by us on a real video.",
    ],
  },

  elevenlabs: {
    label: "ElevenLabs (in the ElevenLabs app — manual)",
    keyName: "elevenlabs",
    api: false,
    note: "no API route: its video-to-video lip-sync models (Sync 3, Veed Lipsync …) are app-only; the exported clips work there",
    manual: [
      "In the ElevenLabs web app open Image & Video, choose a LIP-SYNC model that takes VIDEO + AUDIO (Sync 3, Sync Lipsync 2 Pro, Veed Lipsync / 2.0 — NOT Omnihuman / Fabric / Aurora, which animate a still image).",
      "Upload one clip as the video and its _audio.mp3 as the audio (the clips are in lipsync/). The cost is shown before you submit — try ONE clip first.",
      "Save each result in lipsync/done/ under the SAME name as the clip (seg_001.mp4 …), then menu 4 → “Put the lip-synced clips back”.",
      "Their documentation says: API generation of Image & Video needs a Pro plan or above (a lower plan gets a 402 error); some models/uploads are restricted in the United States; Enterprise workspaces have models disabled until an admin enables them.",
    ],
  },
};

export const apiLipsyncProviders = () => Object.entries(LIPSYNC_PROVIDERS).filter(([, p]) => p.api);
