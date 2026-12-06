// Builds a complete ASS file from the lines (cues) + the style + the theme + the font.
//
// Batch 2: every word is placed at explicit coordinates (\pos) instead of letting libass arrange the line. The reason:
//  1) Enlarging/coloring the active word does not shift its neighbours (no "jitter" in the line).
//  2) We know the center of the word, so the dot/pill is placed precisely.
//  3) The RTL order is decided explicitly by the code (the first word on the right); libass shapes only the letters of a single word.
// The width of each word comes from widthOf (measured by libass itself through measure.js).
import { STYLES, SIZE_FACTOR } from "./styles.js";
import { isRtlText } from "../utils/helpers.js";

const SENTENCE_END = /[.!?؟…。！？]["”')\]»]*$/;
const HOLD = 0.35; // the longest a line stays after its word ends, before the next one begins (a silence)
const TAIL = 0.25; // how long the line stays after the last word
const MIN_EVENT = 0.05;

// ── ASS colors ─────────────────────────────────────────────
function bgr(hex) {
  const h = hex.replace("#", "");
  return `${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}
const colorTag = (hex) => `&H${bgr(hex)}&`;
const alphaHex = (opacity) =>
  Math.round((1 - Math.min(1, Math.max(0, opacity))) * 255)
    .toString(16)
    .toUpperCase()
    .padStart(2, "0");
const styleColor = (hex, opacity = 1) => `&H${alphaHex(opacity)}${bgr(hex)}`;

export function toAssTime(seconds) {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

/** Escapes the text of a word inside an ASS event */
export function escapeAssText(text) {
  return String(text)
    .replace(/\\/g, "＼")
    .replace(/[{}]/g, "")
    .replace(/[\r\n]+/g, " ");
}

const RLM = "\u200F";

/**
 * Batch 5: a single Arabic word in an ASS event is treated by libass as left-to-right, so its final punctuation mark
 * ("،" "." "؟") moves to the wrong side of the word. An invisible RLM mark at both ends fixes the direction.
 */
export function wrapRtl(word) {
  return isRtlText(word) ? `${RLM}${word}${RLM}` : word;
}

// ── Drawing shapes with vector drawing ───────────────────────
const r1 = (n) => Math.round(n);

export function circleDrawing(radius) {
  const r = r1(radius);
  const k = r1(radius * 0.5523);
  const d = r * 2;
  return `m 0 ${r} b 0 ${r - k} ${r - k} 0 ${r} 0 b ${r + k} 0 ${d} ${r - k} ${d} ${r} b ${d} ${r + k} ${r + k} ${d} ${r} ${d} b ${r - k} ${d} 0 ${r + k} 0 ${r}`;
}

export function roundedRectDrawing(w, h, radius) {
  const W = r1(w);
  const H = r1(h);
  const r = Math.max(0, Math.min(r1(radius), r1(Math.min(W, H) / 2)));
  const k = r1(r * 0.5523);
  return (
    `m ${r} 0 l ${W - r} 0 b ${W - r + k} 0 ${W} ${r - k} ${W} ${r} ` +
    `l ${W} ${H - r} b ${W} ${H - r + k} ${W - r + k} ${H} ${W - r} ${H} ` +
    `l ${r} ${H} b ${r - k} ${H} 0 ${H - r + k} 0 ${H - r} ` +
    `l 0 ${r} b 0 ${r - k} ${r - k} 0 ${r} 0`
  );
}

// ── Splitting the words into groups/lines ───────────────────
function buildGroups(words, { maxWidth, maxWords, maxLines, gap }) {
  const groups = [];
  let lines = [];
  let line = [];
  let lineW = 0;
  const closeLine = () => {
    if (line.length) lines.push(line);
    line = [];
    lineW = 0;
  };
  const closeGroup = () => {
    closeLine();
    if (lines.length) groups.push(lines);
    lines = [];
  };
  for (const w of words) {
    const needed = line.length ? lineW + gap + w.w : w.w;
    if (line.length && (needed > maxWidth || line.length >= maxWords)) {
      closeLine();
      if (lines.length >= maxLines) closeGroup();
      line = [w];
      lineW = w.w;
    } else {
      line.push(w);
      lineW = needed;
    }
    if (SENTENCE_END.test(w.word)) closeGroup();
  }
  closeGroup();
  return groups;
}

/**
 * @param {Object} p
 * @param {Array}  p.cues      lines with words (cue.quran=true ← the verse font and a line height of 1.8)
 * @param {string} p.styleId   from STYLES
 * @param {Object} p.theme     from themeService
 * @param {{caption:{name,lineHeight}, quran:{name,lineHeight}}} p.fonts
 * @param {number} p.width/height the dimensions of the output video
 * @param {(word:string, kind:"caption"|"quran")=>number} p.widthOf the width of the word at size 100
 * @param {(kind)=>{top:number,bottom:number}} p.inkOf the ink extent above/below the line center at size 100
 * @param {Object} p.options   size, position, maxWordsPerLine, noSpace, transformWord, safeMargin
 *
 * Batch 3: the safe area — no part of the text (including the box, the pill, the outline and the shadow) appears
 * inside safeMargin (20% by default) from the left, the right and the bottom.
 */
export function buildAss({ cues, styleId, theme, fonts, fontName, width, height, widthOf, inkOf, options = {} }) {
  const style = STYLES[styleId];
  if (!style) throw new Error(`unknown caption style: ${styleId}`);
  const o = { size: "M", position: "bottom", maxWordsPerLine: 4, noSpace: false, safeMargin: 0.2, ...options };
  const transform = options.transformWord ?? ((w) => w);
  const F = fonts ?? {
    caption: { name: fontName ?? "Arial", lineHeight: 1.2 },
    quran: { name: fontName ?? "Arial", lineHeight: 1.8 },
  };
  const ink = inkOf ?? (() => ({ top: 60, bottom: 45 }));

  const vertical = height > width;
  // size: a number = a share of the shorter side (from the font entry's settings), or S/M/L for compatibility with the tests
  const sizeFactor = typeof o.size === "number" ? o.size : SIZE_FACTOR[o.size] ?? SIZE_FACTOR.M;
  const fs = Math.round(Math.min(width, height) * sizeFactor);
  const gap = o.noSpace ? fs * 0.04 : fs * 0.28;
  const layoutScale = style.layoutScale ?? 1;
  const wordsPerLine = style.wordLevel ? o.maxWordsPerLine : Math.max(o.maxWordsPerLine + 3, 7);

  // the safe area and what is reserved inside it for the text's decorations
  const zoneBottom = height * (1 - o.safeMargin);
  const zoneWidth = width * (1 - 2 * o.safeMargin);
  // Batch 3: + a safety margin for the anti-aliasing halo, part of which falls below the ink-measuring threshold (about 2 px showed up in the automated check).
  const deco = theme.outlineWidth + theme.shadow + Math.ceil(fs * 0.03) + 2;
  // Batch 4: the box padding is free now (font entry), so it is limited to keep the box inside the safe area however large the size is.
  const boxPadX = theme.box ? Math.min(theme.box.padX * fs, Math.max(0, (zoneWidth - 2 * deco - fs * 1.5) / 2)) : 0;
  const boxPadY = theme.box ? theme.box.padY * fs : 0;
  const maxWidth = Math.max(fs, zoneWidth - 2 * deco - 2 * boxPadX - (style.pill ? fs * 0.5 : 0));
  const marginTop = height * (vertical ? 0.12 : 0.06);
  const markerRise = style.marker ? fs * 0.95 : 0; // the height of the dot above the center of the text

  const safeFont = (n) => String(n).replace(/,/g, " ");
  const styleLine = (name, font) =>
    `Style: ${name},${safeFont(font)},${fs},${styleColor(theme.text)},${styleColor(theme.text)},${styleColor(theme.outline)},${styleColor("#000000", 0.5)},0,0,0,0,100,100,0,0,1,${theme.outlineWidth},${theme.shadow},5,0,0,0,1`;
  const header = `[Script Info]
Title: Captions
ScriptType: v4.00+
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601
PlayResX: ${width}
PlayResY: ${height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styleLine("Caption", F.caption.name)}
${styleLine("Quran", F.quran.name)}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  // 1) all the words of the lines with their measured widths, then splitting them into groups/lines
  const groupsAll = [];
  for (const cue of cues) {
    const kind = cue.quran ? "quran" : "caption";
    const words = cue.words
      .filter((w) => w.word)
      .map((w) => {
        const shown = transform(w.word);
        const natural = (widthOf(shown, kind) * fs) / 100;
        const shrink = Math.min(1, maxWidth / (natural * layoutScale)); // a word wider than the area is shrunk
        return { ...w, shown, shrink, w: natural * layoutScale * shrink };
      });
    for (const lines of buildGroups(words, { maxWidth, maxWords: wordsPerLine, maxLines: style.maxLines, gap })) {
      groupsAll.push({ lines, kind });
    }
  }

  // 2) building the events
  const events = [];
  const emit = (layer, styleName, start, end, text) => {
    if (end - start < 0.01) return;
    events.push(`Dialogue: ${layer},${toAssTime(start)},${toAssTime(end)},${styleName},,0,0,0,,${text}`);
  };

  const cx = width / 2;

  groupsAll.forEach(({ lines, kind }, gi) => {
    const styleName = kind === "quran" ? "Quran" : "Caption";
    const flat = lines.flat();
    const nLines = lines.length;
    const gStart = flat[0].start;
    const nextStart = groupsAll[gi + 1]?.lines?.[0]?.[0]?.start ?? Infinity;
    const gEnd = Math.min(flat[flat.length - 1].end + TAIL, nextStart);
    const rtl = isRtlText(flat.map((w) => w.word).join(" "));

    // line height: 1.2 for captions and 1.8 for verses (from the font specification), plus the room for the dot above the word
    const lineH = fs * F[kind].lineHeight + (style.marker ? fs * 0.45 : 0);
    const inkK = ink(kind);
    // Batch 3: the enlarged active word (Pop) also grows vertically, so its enlarged height is reserved.
    const grow = style.scale ?? 1;
    const inkTop = (inkK.top * fs * grow) / 100;
    const inkBot = (inkK.bottom * fs * grow) / 100;
    const bottomReserve = Math.max(inkBot, style.pill ? fs * 0.6 : 0) + deco + boxPadY;
    const topReserve = Math.max(inkTop, markerRise) + deco + boxPadY;

    // the center of the first line: computed from the actual ink bounds, then the block is fitted into the safe area
    let firstCenter;
    if (o.position === "top") firstCenter = marginTop + topReserve;
    else if (o.position === "center") firstCenter = height / 2 - ((nLines - 1) * lineH) / 2;
    else firstCenter = zoneBottom - bottomReserve - (nLines - 1) * lineH;
    firstCenter = Math.min(firstCenter, zoneBottom - bottomReserve - (nLines - 1) * lineH);

    const placed = new Map();
    let maxLineW = 0;
    lines.forEach((line, li) => {
      const total = line.reduce((a, w) => a + w.w, 0) + gap * (line.length - 1);
      maxLineW = Math.max(maxLineW, total);
      const y = firstCenter + li * lineH;
      let cursor = 0;
      for (const w of line) {
        const x = rtl ? cx + total / 2 - cursor - w.w / 2 : cx - total / 2 + cursor + w.w / 2;
        placed.set(w, { x, y });
        cursor += w.w + gap;
      }
    });

    // the theme box behind the block (computed from the ink so that it stays inside the safe area)
    if (theme.box) {
      const top = firstCenter - Math.max(inkTop, fs * 0.55) - boxPadY;
      const bottom = firstCenter + (nLines - 1) * lineH + inkBot + boxPadY;
      const bw = maxLineW + boxPadX * 2;
      emit(
        0,
        styleName,
        gStart,
        gEnd,
        `{\\an5\\pos(${cx.toFixed(1)},${((top + bottom) / 2).toFixed(1)})\\bord0\\shad0\\1c${colorTag(theme.box.color)}\\1a&H${alphaHex(theme.box.opacity)}&\\p1}${roundedRectDrawing(bw, bottom - top, theme.box.radius * fs)}{\\p0}`
      );
    }

    const wordTag = (w, { color, extraScale = 1, animate }) => {
      const { x, y } = placed.get(w);
      const pct = Math.round(w.shrink * extraScale * 100);
      let tags = `\\an5\\pos(${x.toFixed(1)},${y.toFixed(1)})\\1c${colorTag(color)}`;
      if (pct !== 100) {
        if (animate) {
          const from = Math.round(pct * 0.78);
          tags += `\\fscx${from}\\fscy${from}\\t(0,90,\\fscx${pct}\\fscy${pct})`;
        } else tags += `\\fscx${pct}\\fscy${pct}`;
      }
      return `{${tags}}${wrapRtl(escapeAssText(w.shown))}`;
    };

    if (!style.wordLevel) {
      for (const w of flat) emit(2, styleName, gStart, gEnd, wordTag(w, { color: theme.text }));
      return;
    }

    // active-word styles: a time slot (slot) for each word
    flat.forEach((active, k) => {
      const next = flat[k + 1];
      const slotStart = k === 0 ? gStart : active.start;
      let slotEnd = next ? Math.min(next.start, active.end + HOLD) : active.end + TAIL;
      slotEnd = Math.min(Math.max(slotEnd, slotStart + MIN_EVENT), gEnd);
      if (slotEnd - slotStart < 0.01) return;

      const { x, y } = placed.get(active);

      if (style.pill) {
        const pw = active.w + fs * 0.5;
        const ph = fs * 1.15;
        emit(
          1,
          styleName,
          slotStart,
          slotEnd,
          `{\\an5\\pos(${x.toFixed(1)},${(y + fs * 0.02).toFixed(1)})\\bord0\\shad0\\1c${colorTag(theme.active)}\\p1}${roundedRectDrawing(pw, ph, ph / 2)}{\\p0}`
        );
      }

      for (const w of flat) {
        const isActive = w === active;
        let color = theme.text;
        if (isActive && style.activeColor) color = theme.active;
        if (isActive && style.pill) color = theme.pillText;
        emit(
          2,
          styleName,
          slotStart,
          slotEnd,
          wordTag(w, { color, extraScale: isActive && style.scale ? style.scale : 1, animate: isActive && style.animate })
        );
      }

      if (style.marker) {
        const r = fs * 0.16;
        emit(
          3,
          styleName,
          slotStart,
          slotEnd,
          `{\\an5\\pos(${x.toFixed(1)},${(y - fs * 0.78).toFixed(1)})\\bord0\\shad0\\1c${colorTag(theme.marker)}\\p1}${circleDrawing(r)}{\\p0}`
        );
      }
    });
  });

  return header + events.join("\n") + "\n";
}
