// SRT format: the exchange medium with text editors (manual review) and with ready-made subtitle files.

export function toSrtTime(seconds) {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const p = (n, l = 2) => String(n).padStart(l, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(ms, 3)}`;
}

export function parseSrtTime(str) {
  const m = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/.exec(str);
  if (!m) return NaN;
  const ms = Number(m[4].padEnd(3, "0"));
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + ms / 1000;
}

export function formatSrt(cues) {
  return (
    cues
      .map(
        (c, i) =>
          `${i + 1}\n${toSrtTime(c.start)} --> ${toSrtTime(c.end)}\n${String(c.text).replace(/\s*\n\s*/g, " ").trim()}\n`
      )
      .join("\n") 
  );
}

/** Parses SRT text into [{start,end,text}] — tolerant of a BOM, CRLF and missing numbering lines. */
export function parseSrt(content) {
  const text = String(content).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    const [a, b] = lines[timeIdx].split("-->");
    const start = parseSrtTime(a);
    const end = parseSrtTime(b);
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const body = lines.slice(timeIdx + 1).join(" ").replace(/\s+/g, " ").trim();
    cues.push({ start, end, text: body });
  }
  return cues;
}
