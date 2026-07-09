/**
 * @raviraj87/armorcode-mcp · config.ts
 * Environment configuration loader.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

export type ArmorCodeConfig = {
  url: string;
  apiToken: string;
  writeEnabled: boolean;
};

function envFlag(name: string, defaultValue = false): boolean {
  const v = process.env[name];
  if (v === undefined || v.trim() === "") return defaultValue;
  const n = v.trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(n)) return false;
  return ["1", "true", "yes", "on"].includes(n);
}

export function loadConfig(): ArmorCodeConfig {
  const url = process.env.ARMORCODE_URL;
  const apiToken = process.env.ARMORCODE_API_TOKEN ?? process.env.ARMORCODE_API_KEY;
  if (!url) throw new Error("Missing required environment variable: ARMORCODE_URL");
  if (!apiToken) {
    throw new Error("Missing required environment variable: ARMORCODE_API_TOKEN (or ARMORCODE_API_KEY)");
  }
  return {
    url: url.replace(/\/+$/, ""),
    apiToken,
    writeEnabled: envFlag("ARMORCODE_WRITE_ENABLED", false),
  };
}
