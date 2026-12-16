#!/usr/bin/env node
// A first start without the installed packages is explained in plain words (the start file installs them by itself; this covers `node bin/dub-cli.js` run directly).
let main;
try {
  ({ main } = await import("../src/index.js"));
} catch (err) {
  if (err && err.code === "ERR_MODULE_NOT_FOUND" && /chalk|inquirer/.test(String(err.message))) {
    console.error("\nFirst-time setup is needed.");
    console.error(process.platform === "win32" ? "Double-click \"Awasil Dub.bat\" (or Install.bat) in the tool's folder: it installs everything by itself." : "Run once in the tool's folder:  npm install");
    process.exit(1);
  }
  throw err;
}

main().catch((err) => {
  console.error("\nAwasil Dub CLI crashed unexpectedly:\n");
  console.error(err);
  process.exitCode = 1;
});
