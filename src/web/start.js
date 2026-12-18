// start.js — v1.5.0: switches the tool to the web frontend (`node bin/dub-cli.js --web`): starts the local server, tells the terminal window the address once,
// opens the page, and from then on every line and question of the tool goes to the page (ui.js → session.js).
import { createSession } from "./session.js";
import { startWebServer, openBrowser } from "./server.js";
import { useWebFrontend } from "../utils/ui.js";
import config from "../config.js";

/** @param {{port?:number, open?:(url:string)=>boolean, print?:(t:string)=>void}} o */
export async function startWebMode({ port = 0, open = openBrowser, print = (t) => console.log(t) } = {}) {
  const session = createSession();
  const server = await startWebServer({ session, port, jobsDir: config.jobs.dir });
  print(`\nAwasil Dub is open in your browser:\n  ${server.url}\nKeep this window open while you work. Closing it stops the tool.\n(Finished dubs and voices appear on the page, with a player, right where they are made.)\n`);
  const opened = open(server.url);
  if (!opened) print("The browser could not be opened by itself — copy the address above into it.");
  useWebFrontend(session);
  return {
    session, server,
    /** The tool has finished (Quit): the page is told, then the server stops. */
    async finish() { server.bye(); await new Promise((r) => setTimeout(r, 300)); await server.close(); useWebFrontend(null); },
  };
}
