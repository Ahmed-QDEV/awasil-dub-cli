// lineSplit.js — Batch v0.9.0: turns the output of an external program into lines, telling real lines from progress-bar redraws.
//
// Why: the local voice model used to write straight into the terminal (stdio "inherit"), which broke the loading animation. Now its output is piped through
// here: a line ended by "\n" (or "\r\n") is a real message → onLine (printed and kept); a line ended by a lone "\r" is a progress bar redrawing itself (tqdm)
// → onProgress (shown on the animated status line only, never piled up on screen).
export function createLineSplitter({ onLine, onProgress = () => {} }) {
  let buf = "";
  let pendingCR = false; // a "\r" was the last character seen: "\r\n" (a real line end) or a bar redraw — decided by the next character
  const clean = (t) => t.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim(); // colour/cursor codes of the program are not shown

  function line(t) {
    const c = clean(t);
    if (c) onLine(c);
  }
  return {
    feed(chunk) {
      for (const ch of String(chunk)) {
        if (pendingCR) {
          pendingCR = false;
          if (ch === "\n") { line(buf); buf = ""; continue; } // "\r\n"
          const c = clean(buf); // a lone "\r": what came before was a progress redraw
          if (c) onProgress(c);
          buf = "";
        }
        if (ch === "\r") pendingCR = true;
        else if (ch === "\n") { line(buf); buf = ""; }
        else buf += ch;
      }
    },
    /** At the end of the program: whatever is left is a real line. */
    flush() {
      if (pendingCR) pendingCR = false;
      line(buf);
      buf = "";
    },
  };
}
