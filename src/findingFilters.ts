/**
 * @raviraj87/armorcode-mcp · findingFilters.ts
 * Finding search filter normalization helpers.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import type { AcRecord } from "./types.js";

export function normalizeSeverityList(values: string[]): string[] {
  const out = new Set<string>();
  for (const raw of values) {
    const s = raw.trim().toUpperCase();
    if (!s) continue;
    if (s === "CRITICAL" || s === "CRIT") out.add("CRITICAL");
    else if (s === "HIGH") out.add("HIGH");
    else if (s === "MEDIUM" || s === "MED") out.add("MEDIUM");
    else if (s === "LOW") out.add("LOW");
    else if (s === "INFO" || s === "INFORMATIONAL") out.add("INFO");
    else out.add(s);
  }
  return [...out];
}

export function normalizeStatusList(values: string[]): string[] {
  return values.map((s) => s.trim().toUpperCase()).filter(Boolean);
}

/** ArmorCode AQL FindingAge uses first-detected date, not last seen. */
export function findingFoundTimestamp(f: AcRecord): number {
  return Number(f.foundOn ?? f.foundOnDate ?? 0);
}

export function findingLastSeenTimestamp(f: AcRecord): number {
  return Number(f.lastSeenDate ?? 0);
}

export function hasTagPrefix(tags: unknown, prefix: string): boolean {
  const p = prefix.toLowerCase();
  return (Array.isArray(tags) ? tags : []).some((t) => String(t).toLowerCase().startsWith(p));
}

export function matchesFindingFilters(
  f: AcRecord,
  opts: {
    severity?: string[];
    excludeTagPrefix?: string;
    findingAgeDays?: number;
    nowMs?: number;
  },
): boolean {
  if (opts.severity?.length) {
    const allowed = new Set(normalizeSeverityList(opts.severity));
    if (!allowed.has(String(f.severity ?? "").toUpperCase())) return false;
  }
  if (opts.excludeTagPrefix && hasTagPrefix(f.tags, opts.excludeTagPrefix)) return false;
  if (opts.findingAgeDays != null && opts.findingAgeDays > 0) {
    const cutoff = (opts.nowMs ?? Date.now()) - opts.findingAgeDays * 24 * 60 * 60 * 1000;
    const ts = findingFoundTimestamp(f);
    if (ts > 0 && ts < cutoff) return false;
  }
  return true;
}

export function productExploitabilityTag(exploitable: boolean): string {
  return exploitable ? "product_exploitability:exploitable" : "product_exploitability:not exploitable";
}

export function computeStats(findings: AcRecord[]): AcRecord {
  const bySeverity: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const f of findings) {
    const sev = String(f.severity ?? "UNKNOWN").toUpperCase();
    const st = String(f.status ?? "UNKNOWN").toUpperCase();
    bySeverity[sev] = (bySeverity[sev] ?? 0) + 1;
    byStatus[st] = (byStatus[st] ?? 0) + 1;
  }
  return { total: findings.length, bySeverity, byStatus, source: "computed_from_search" };
}
