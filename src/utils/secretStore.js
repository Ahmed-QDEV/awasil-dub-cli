// secretStore.js — v1.5.4: where the encrypted values live (see vault.js for how they are sealed).
//   keys store   <folder of the shared settings path>/.awasil-cli-vault       API keys, shared by every copy of the tool (survives re-extracting or updating the tool folder)
//   texts store  <settings file without .json>.vault                           the private text settings of THIS copy of the tool (next to its settings.json)
//   key record   <folder of the shared settings path>/.awasil-cli-vault-key    the data key (wrapped by the Windows account on Windows)
import os from "node:os";
import path from "node:path";
import config from "../config.js";
import { openStore } from "./vault.js";

/** The shared settings path (~/.awasil-cli-settings.json unless AWASIL_SETTINGS_PATH says otherwise); the key store sits in the same folder. */
export const keysPath = () => process.env.AWASIL_SETTINGS_PATH || path.join(os.homedir(), ".awasil-cli-settings.json");
export const keyRecordPath = () => path.join(path.dirname(keysPath()), ".awasil-cli-vault-key");
export const keysStorePath = () => path.join(path.dirname(keysPath()), ".awasil-cli-vault");
export const textsStorePath = () => `${config.settingsFile.replace(/\.json$/i, "")}.vault`;

const stores = new Map();
// one opened store per (file, key record): a test or a person who points AWASIL_SETTINGS_PATH elsewhere gets its own
const store = (file) => {
  const id = `${file}|${keyRecordPath()}`;
  if (!stores.has(id)) stores.set(id, openStore({ file, keyFile: keyRecordPath() }));
  return stores.get(id);
};
export const keyStore = () => store(keysStorePath());
export const textStore = () => store(textsStorePath());
/** Forget the opened stores (tests that change paths inside one process). */
export const resetStores = () => stores.clear();
