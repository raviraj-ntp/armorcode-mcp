/**
 * @raviraj87/armorcode-mcp · utils.ts
 * Response parsing and list extraction utilities.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import type { AcRecord } from "./types.js";

export function listContent(data: unknown): AcRecord[] {
  if (Array.isArray(data)) return data as AcRecord[];
  if (data && typeof data === "object") {
    const o = data as AcRecord;
    if (Array.isArray(o.content)) return o.content as AcRecord[];
    if (Array.isArray(o.data)) return o.data as AcRecord[];
    const nested = o.data as AcRecord | undefined;
    if (nested && Array.isArray(nested.content)) return nested.content as AcRecord[];
    if (nested && Array.isArray(nested.findings)) return nested.findings as AcRecord[];
  }
  return [];
}
