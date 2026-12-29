// numberedMenu.js — v1.2.0: the terminal side of the numbered menu (see numberedMenuCore.js for the layout and the keys).
import readline from "node:readline";
import { westernDigits } from "./keyboard.js";
import chalk from "chalk";
import { itemName, itemValue, menuLines, moveCursor, jumpTo, startIndex, rowsOf } from "./numberedMenuCore.js";

const STYLE = { green: chalk.green, bold: chalk.bold, gray: chalk.gray, cyan: chalk.cyan, red: chalk.red };

/** The interactive menu. Resolves with the chosen value. Needs a TTY on stdin and stdout. */
export function numberedSelect({ message, choices, def, pageSize = 12, stdin = process.stdin, stdout = process.stdout }) {
  return new Promise((resolve) => {
    const items = choices.filter((c) => c !== undefined && c !== null);
    let cursor = startIndex(items, def), typed = "", typedAt = 0, drawn = 0;
    const draw = () => {
      const lines = menuLines({ message, items, cursor, pageSize, style: STYLE });
      if (drawn) stdout.write(`\x1b[${drawn}A\x1b[0J`);
      stdout.write(lines.join("\n") + "\n");
      drawn = rowsOf(lines, stdout.columns);
    };
    const finish = (value, name) => {
      stdin.off("keypress", onKey);
      if (stdin.isTTY) stdin.setRawMode(false);
      stdin.pause();
      if (drawn) stdout.write(`\x1b[${drawn}A\x1b[0J`);
      stdout.write(`${chalk.green("?")} ${chalk.bold(message)} ${chalk.cyan(name)}\n\x1b[?25h`);
      resolve(value);
    };
    const onKey = (str, key = {}) => {
      if (key.ctrl && key.name === "c") { stdout.write("\x1b[?25h\n"); process.exit(130); }
      if (key.name === "up" || key.name === "down" || key.name === "home" || key.name === "end") { typed = ""; cursor = moveCursor(cursor, items.length, key.name); return draw(); }
      if (key.name === "return" || key.name === "enter") return finish(itemValue(items[cursor]), itemName(items[cursor]));
      const digit = westernDigits(str); // v1.6.2: Arabic digits choose too
      if (/^[0-9]$/.test(digit)) {
        const now = Date.now();
        if (now - typedAt > 1200) typed = "";
        typedAt = now;
        ({ typed, cursor } = jumpTo(typed, digit, items.length, cursor));
        return draw();
      }
    };
    readline.emitKeypressEvents(stdin);
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdout.write("\x1b[?25l");
    stdin.on("keypress", onKey);
    draw();
  });
}
