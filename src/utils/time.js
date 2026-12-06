// time.js — "mm:ss.mmm" in the review file (minutes may exceed 59: 75:00.000 = 1 h 15 min).
export function formatTime(sec) {
  let ms = Math.round(Math.max(0, Number(sec) || 0) * 1000);
  const m = Math.floor(ms / 60000);
  ms -= m * 60000;
  const s = Math.floor(ms / 1000);
  ms -= s * 1000;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

/** "mm:ss.mmm", "h:mm:ss.mmm" or plain seconds → seconds (NaN if invalid). */
export function parseTime(input) {
  const str = String(input ?? "").trim();
  const m = str.match(/^(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d{1,3})?)$/);
  if (m) return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  if (/^\d+(\.\d+)?$/.test(str)) return Number(str);
  return NaN;
}

/** 83.4 → "1m 23s" · 7.25 → "7.3s" */
export function formatDuration(sec) {
  const s = Math.max(0, Number(sec) || 0);
  if (s < 60) return `${s.toFixed(1)}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = Math.round(s % 60);
  return h ? `${h}h ${m}m ${r}s` : `${m}m ${r}s`;
}

export const round3 = (n) => Math.round(n * 1000) / 1000;
