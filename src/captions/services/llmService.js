// AI providers (Anthropic / DeepSeek / Ollama) through a direct fetch — no SDK.
// Used for the translation and for choosing the short clips. The keys come from the settings file, not from .env.
import { retry } from "../utils/retry.js";

export class AiError extends Error {
  constructor(message, { code = "ai_error" } = {}) {
    super(message);
    this.name = "AiError";
    this.code = code;
  }
}

export const PROVIDERS = ["anthropic", "deepseek", "ollama"];

export function providerNeedsKey(provider) {
  return provider === "anthropic" || provider === "deepseek";
}

export function providerReady(settings) {
  const p = settings.providers[settings.provider];
  if (!p) return false;
  return providerNeedsKey(settings.provider) ? Boolean(p.apiKey) : true;
}

async function postJson(fetchImpl, url, headers, body) {
  let res;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  } catch (err) {
    throw new AiError(`network error: ${err.message}`, { code: "network" });
  }
  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      /* ignore */
    }
    throw new AiError(`HTTP ${res.status} from AI provider ${detail}`, { code: res.status === 401 ? "auth" : "http" });
  }
  return res.json();
}

/**
 * Builds a unified client: client.complete(prompt, {maxTokens}) → the text of the reply.
 * fetchImpl can be injected to test the logic without a network.
 */
export function createLlmClient(settings, { fetchImpl = globalThis.fetch } = {}) {
  const provider = settings.provider;
  const cfg = settings.providers[provider];
  if (!cfg) throw new AiError(`unknown AI provider: ${provider}`, { code: "config" });
  if (providerNeedsKey(provider) && !cfg.apiKey) {
    throw new AiError(`missing API key for ${provider}`, { code: "missing_key" });
  }

  const complete = async (prompt, { maxTokens = 4096 } = {}) => {
    if (provider === "anthropic") {
      const data = await postJson(
        fetchImpl,
        "https://api.anthropic.com/v1/messages",
        { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" },
        { model: cfg.model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }
      );
      return (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
    }
    if (provider === "deepseek") {
      const data = await postJson(
        fetchImpl,
        "https://api.deepseek.com/chat/completions",
        { authorization: `Bearer ${cfg.apiKey}` },
        {
          model: cfg.model,
          max_tokens: Math.min(maxTokens, 8000),
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_object" },
        }
      );
      return data.choices?.[0]?.message?.content ?? "";
    }
    const data = await postJson(fetchImpl, `${cfg.baseUrl}/api/generate`, {}, {
      model: cfg.model,
      prompt,
      stream: false,
      format: "json",
    });
    return data.response ?? "";
  };

  return { provider, model: cfg.model, complete };
}

/** A fake client for the --dry-run mode: it translates by adding a prefix and chooses fixed clips */
export function createMockClient() {
  return {
    provider: "mock",
    model: "mock",
    async complete(prompt) {
      const marker = "INPUT:";
      const idx = prompt.lastIndexOf(marker);
      if (idx !== -1 && prompt.includes("translations")) {
        const input = JSON.parse(prompt.slice(idx + marker.length));
        return JSON.stringify({
          translations: input.lines.map((l) => ({ id: l.id, text: `[EN] ${l.text}` })),
        });
      }
      return JSON.stringify({
        clips: [
          { title: "Mock clip 1", hook: "", start_time: 1, end_time: 6, reason: "mock" },
          { title: "Mock clip 2", hook: "", start_time: 7, end_time: 12, reason: "mock" },
        ],
      });
    },
  };
}

/** Extracts the first JSON block from a reply that may contain Markdown or extra talk */
export function extractJsonBlock(rawText) {
  const t = String(rawText).replace(/```json|```/g, "").trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a === -1 || b === -1) return t;
  return t.slice(a, b + 1);
}

/**
 * Asks the model for JSON and validates it. On failure it asks again (up to retries times) with a "rephrasing prompt",
 * then throws a clear AiError — no silent repair of the content.
 */
export async function completeJson(client, prompt, validate, { retries = 3, maxTokens = 4096, delayMs = 0, onFailedAttempt } = {}) {
  let lastRaw = "";
  try {
    return await retry(
      async (attempt) => {
        const p = attempt === 1 ? prompt : buildRepairPrompt(lastRaw);
        // Batch 2: connection/authentication errors pass through as they are (with their code); we wrap only parsing and validation errors.
        const raw = await client.complete(p, { maxTokens });
        try {
          const parsed = JSON.parse(extractJsonBlock(raw));
          validate(parsed);
          return parsed;
        } catch (e) {
          lastRaw = raw;
          throw new AiError(`invalid AI response: ${e.message}`, { code: "invalid_response" });
        }
      },
      {
        retries,
        delayMs,
        onFailedAttempt: (e) => {
          // authentication errors are not solved by retrying
          if (e.code === "auth" || e.code === "missing_key") e.noRetry = true;
          if (onFailedAttempt) onFailedAttempt(e);
        },
      }
    );
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(e.message);
  }
}

function buildRepairPrompt(previousRaw) {
  return `The previous reply was expected to be strictly valid JSON but could not be used:
"""
${previousRaw}
"""

Return only the corrected JSON object, with no text outside it and no Markdown fences. Keep the same data and meaning; fix only the format and any missing or mismatched fields.`;
}

// ───────────────────────── choosing the short clips ─────────────────────────

const fmt = (s) => s.toFixed(1);

export function buildClipsPrompt({ cues, videoDuration, clipsCount, minDuration, maxDuration }) {
  const transcript = cues.map((c) => `[${fmt(c.start)}-${fmt(c.end)}] ${c.text}`).join("\n");
  return `You are a viral short-form video editor. Select the ${clipsCount} best segments from the timestamped transcript below to publish as vertical shorts.

Total duration: about ${Math.round(videoDuration)} seconds. Each segment must last between ${minDuration} and ${maxDuration} seconds.

Selection criteria, in order:
1. The segment opens within its first 1-3 seconds with a strong hook (a shocking question, a surprising number, a bold claim, or a clear promise of value).
2. The segment is self-contained: clear beginning, development and a conclusion that delivers complete value.
3. start_time and end_time fall on sentence boundaries taken from the timestamps given; never cut mid-sentence.
4. Segments are different in topic and do not overlap in time.
5. Order the clips by hook strength, strongest first.

Reply with valid JSON only, exactly in this shape:
{"clips":[{"title":"short catchy title under 8 words, in the transcript language","hook":"the opening hook sentence","start_time":0.0,"end_time":45.0,"reason":"one sentence"}]}

TRANSCRIPT:
${transcript}`;
}

export function validateClips(parsed) {
  if (!parsed || !Array.isArray(parsed.clips) || parsed.clips.length === 0) {
    throw new Error("clips must be a non-empty array");
  }
  for (const c of parsed.clips) {
    if (typeof c.start_time !== "number" || typeof c.end_time !== "number" || c.end_time <= c.start_time) {
      throw new Error("each clip needs numeric start_time < end_time");
    }
  }
}

/** Moves the start/end of the clip to the boundaries of the caption lines and trims it to the duration of the video */
export function snapClip(clip, cues, videoDuration) {
  let start = Math.max(0, clip.start_time);
  let end = Math.min(videoDuration, clip.end_time);
  const startCue = [...cues].reverse().find((c) => c.start <= start + 0.3);
  if (startCue) start = startCue.start;
  const endCue = cues.find((c) => c.end >= end - 0.3);
  if (endCue) end = Math.min(videoDuration, endCue.end);
  return { ...clip, start_time: start, end_time: end };
}

/** An even distribution without AI, used only if the connection fails completely */
export function ruleBasedFallback({ videoDuration, clipsCount, minDuration, maxDuration }) {
  const len = Math.min(maxDuration, Math.max(minDuration, 45));
  const count = Math.max(1, Math.min(clipsCount, Math.floor(videoDuration / len) || 1));
  const gap = Math.max((videoDuration - len * count) / (count + 1), 0);
  const clips = Array.from({ length: count }, (_, i) => {
    const start = gap * (i + 1) + len * i;
    return {
      title: `Auto clip ${i + 1}`,
      hook: "",
      start_time: Number(start.toFixed(2)),
      end_time: Number(Math.min(start + len, videoDuration).toFixed(2)),
      reason: "fallback: AI unavailable",
    };
  });
  return clips;
}

/** Returns {clips, isFallback} */
export async function selectClips({ cues, videoDuration, clipsCount, minDuration, maxDuration, client, retries = 3, delayMs = 0, onFailedAttempt }) {
  try {
    const parsed = await completeJson(
      client,
      buildClipsPrompt({ cues, videoDuration, clipsCount, minDuration, maxDuration }),
      validateClips,
      { retries, maxTokens: 2000, delayMs, onFailedAttempt }
    );
    const clips = parsed.clips
      .slice(0, clipsCount)
      .map((c) => snapClip(c, cues, videoDuration))
      .filter((c) => c.end_time - c.start_time >= Math.min(5, minDuration));
    if (!clips.length) throw new AiError("no usable clips after validation");
    return { clips, isFallback: false };
  } catch (err) {
    return { clips: ruleBasedFallback({ videoDuration, clipsCount, minDuration, maxDuration }), isFallback: true, error: err };
  }
}
