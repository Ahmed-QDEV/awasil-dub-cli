#!/usr/bin/env node
import { main } from "../src/index.js";

main().catch((err) => {
  console.error("\nAwasil Dub CLI crashed unexpectedly:\n");
  console.error(err);
  process.exitCode = 1;
});
