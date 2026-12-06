// aiProviders.js — optional automatic translation: Claude, DeepSeek, Kimi, local Ollama.
// There is deliberately NO OpenAI/ChatGPT adapter.
import config from "../config.js";
import { postJson } from "./http.js";
import { getKey, assertNotOpenAi } from "./keys.js";
import { AppError } from "../utils/AppError.js";

export const TRANSLATE_PROVIDERS = {
  claude: { label: "Claude (Anthropic)", keyName: "claude" },
  deepseek: { label: "DeepSeek", keyName: "deepseek" },
  kimi: { label: "Kimi (Moonshot)", keyName: "kimi" },
  ollama: { label: "Ollama (local, free)", keyName: null },
};

const needKey = (id) => {
  const k = getKey(TRANSLATE_PROVIDERS[id].keyName);
  if (!k) throw new AppError(`No API key for ${TRANSLATE_PROVIDERS[id].label}. Add it in Settings → API.`, "API_AUTH");
  return k;
};
const fromChoices = (j) => ({ text: j.choices?.[0]?.message?.content ?? "", truncated: j.choices?.[0]?.finish_reason === "length" });

const ADAPTERS = {
  async claude(system, user, s) {
    assertNotOpenAi(s.claudeModel);
    const j = await postJson(
      "https://api.anthropic.com/v1/messages",
      { "x-api-key": needKey("claude"), "anthropic-version": "2023-06-01" },
      { model: s.claudeModel, max_tokens: config.ai.maxTokens.claude, system, messages: [{ role: "user", content: user }] },
      "Claude"
    );
    return { text: (j.content || []).map((b) => b.text || "").join("\n"), truncated: j.stop_reason === "max_tokens" };
  },
  async deepseek(system, user, s) {
    assertNotOpenAi(s.deepseekModel);
    return fromChoices(
      await postJson("https://api.deepseek.com/chat/completions", { Authorization: `Bearer ${needKey("deepseek")}` },
        { model: s.deepseekModel, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.3, max_tokens: config.ai.maxTokens.deepseek }, "DeepSeek")
    );
  },
  async kimi(system, user, s) {
    assertNotOpenAi(s.kimiModel);
    return fromChoices(
      await postJson("https://api.moonshot.cn/v1/chat/completions", { Authorization: `Bearer ${needKey("kimi")}` },
        { model: s.kimiModel, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.3, max_tokens: config.ai.maxTokens.kimi }, "Kimi")
    );
  },
  async ollama(system, user, s) {
    assertNotOpenAi(s.ollamaUrl, s.ollamaModel);
    const j = await postJson(`${s.ollamaUrl.replace(/\/+$/, "")}/api/chat`, {},
      { model: s.ollamaModel, stream: false, options: { num_predict: config.ai.maxTokens.ollama }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, "Ollama");
    return { text: j.message?.content ?? "", truncated: j.done_reason === "length" };
  },
};

export async function callAI(providerId, system, user, settings) {
  assertNotOpenAi(providerId);
  const adapter = ADAPTERS[providerId];
  if (!adapter) throw new AppError(`Unsupported AI provider "${providerId}". Supported: ${Object.keys(ADAPTERS).join(", ")}.`, "API_CONFIG");
  return adapter(system, user, settings);
}
