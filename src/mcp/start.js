// start.js — v1.5.2: `node bin/dub-cli.js --mcp`. The tool becomes an MCP server on its standard input/output. Everything the tool prints goes to the session (like the web
// page and the agent mode); stray console output is sent to stderr so it can never corrupt the protocol on stdout.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSession } from "../web/session.js";
import { useWebFrontend, setAgentMode } from "../utils/ui.js";
import { makeHandlers } from "../agent/start.js";
import { createMcpServer, serveStdio } from "./server.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

/** The setup line a person pastes into their assistant's MCP settings (also printed by `--mcp-config`). */
export const mcpConfigSnippet = (dir = root) => JSON.stringify({ mcpServers: { "awasil-dub": { command: "node", args: [path.join(dir, "bin", "dub-cli.js"), "--mcp"] } } }, null, 2);

export async function startMcpMode({ runMenu, input = process.stdin } = {}) {
  const protocolWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = /** @type {any} */ ((...a) => process.stderr.write(.../** @type {[any]} */ (a))); // nothing but protocol lines may reach stdout
  const session = createSession();
  useWebFrontend(session); setAgentMode(true);
  const server = createMcpServer({ handlers: makeHandlers({ runMenu }), session, version: VERSION });
  process.stderr.write(`Awasil Dub — MCP server (v${VERSION}) ready on standard input/output.\n`);
  await serveStdio({ server, input, write: (line) => protocolWrite(line) });
}
