/**
 * @raviraj87/armorcode-mcp · tools/common.ts
 * Shared tool registration and response helpers.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export type WriteMode = { dryRun: boolean; notice?: string };

export function resolveWriteMode(requestedDryRun: boolean | undefined, writeEnabled: boolean): WriteMode {
  if (requestedDryRun !== false) return { dryRun: true };
  if (!writeEnabled) {
    return {
      dryRun: true,
      notice: "Writes disabled (ARMORCODE_WRITE_ENABLED not set or false). Preview only.",
    };
  }
  return { dryRun: false };
}

export function splitCsv(value: string): string[] | undefined {
  const items = value.split(",").map((s) => s.trim()).filter(Boolean);
  return items.length ? items : undefined;
}
