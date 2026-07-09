/**
 * @raviraj87/armorcode-mcp · scripts/test-readonly.mjs
 * Read-only integration smoke test script.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import { ArmorCodeClient } from "../dist/client.js";
import { loadConfig } from "../dist/config.js";

const config = loadConfig();
const client = new ArmorCodeClient(config);
/** @type {{ ok: boolean; tests: { name: string; status: string; preview?: string; error?: string }[] }} */
const out = { ok: true, tests: [] };

async function run(name: string, fn: () => Promise<unknown>) {
  try {
    const result = await fn();
    const s = JSON.stringify(result);
    out.tests.push({ name, status: "ok", preview: s.length > 500 ? `${s.slice(0, 500)}...` : s });
  } catch (err) {
    out.ok = false;
    out.tests.push({ name, status: "fail", error: err instanceof Error ? err.message : String(err) });
  }
}

await run("armorcode_list_products", () => client.listProducts("", 3));

console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
