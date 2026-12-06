// logger.js — appends to logs/dub-cli.log (never throws).
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "../config.js";

const dir = path.join(PROJECT_ROOT, "logs");
export function log(msg) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "dub-cli.log"), `${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* logging must never break the tool */
  }
}
