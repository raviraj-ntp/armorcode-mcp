/**
 * @raviraj87/armorcode-mcp · query.ts
 * Parse ArmorCode AQL and findings-page URLs into /api/findings filters.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import type { ArmorCodeCatalogClient } from "./types.js";
import type { AcRecord } from "./types.js";
import { listContent } from "./utils.js";
import { normalizeStatusList } from "./findingFilters.js";

export type ParsedAql = {
  status?: string[];
  severity?: string[];
  source?: string[];
  cves?: string[];
  tags?: string[];
  productNames: string[];
  subProductNames: string[];
  unsupported: string[];
};

const LIST_FIELDS: Record<string, keyof ParsedAql> = {
  status: "status",
  severity: "severity",
  source: "source",
  cve: "cves",
  cveid: "cves",
  tag: "tags",
  tags: "tags",
};

/** Severity values as the findings UI sends them. */
export function uiSeverity(values: string[]): string[] {
  return values.map((raw) => {
    const s = raw.trim().toUpperCase();
    if (s === "CRITICAL" || s === "CRIT") return "Critical";
    if (s === "HIGH") return "High";
    if (s === "MEDIUM" || s === "MED") return "Medium";
    if (s === "LOW") return "Low";
    if (s === "INFO" || s === "INFORMATIONAL") return "Info";
    return raw.trim();
  });
}

function unquote(value: string): string {
  const t = value.trim();
  if (t.length >= 2 && ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"')))) {
    return t.slice(1, -1);
  }
  return t;
}

function splitAnd(input: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      buf += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      buf += c;
      continue;
    }
    if (/\s/.test(c) && /^and\s+/i.test(input.slice(i + 1))) {
      parts.push(buf.trim());
      buf = "";
      i += 1 + /^and/i.exec(input.slice(i + 1))![0].length;
      continue;
    }
    buf += c;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.filter(Boolean);
}

function splitList(input: string): string[] {
  const inner = input.trim().replace(/^\(/, "").replace(/\)$/, "");
  const values: string[] = [];
  let buf = "";
  let quote: string | null = null;
  for (const c of inner) {
    if (quote) {
      if (c === quote) quote = null;
      else buf += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === ",") {
      if (buf.trim()) values.push(unquote(buf));
      buf = "";
      continue;
    }
    buf += c;
  }
  if (buf.trim()) values.push(unquote(buf));
  return values;
}

export function parseAql(aql: string): ParsedAql {
  const text = aql.trim();
  if (!text) throw new Error("AQL query is empty");
  const parsed: ParsedAql = { productNames: [], subProductNames: [], unsupported: [] };
  for (const clause of splitAnd(text)) {
    const match = /^([A-Za-z][\w.]*)\s+(=|IN)\s+(.+)$/i.exec(clause.trim());
    if (!match) {
      parsed.unsupported.push(clause);
      continue;
    }
    const field = match[1].toLowerCase();
    const op = match[2].toUpperCase();
    const values = op === "IN" ? splitList(match[3]) : [unquote(match[3])];
    if (!values.length) {
      parsed.unsupported.push(clause);
      continue;
    }
    if (field === "product") parsed.productNames.push(...values);
    else if (field === "subproduct") parsed.subProductNames.push(...values);
    else if (LIST_FIELDS[field]) {
      const key = LIST_FIELDS[field] as "status" | "severity" | "source" | "cves" | "tags";
      parsed[key] = [...(parsed[key] ?? []), ...values];
    } else parsed.unsupported.push(clause);
  }
  if (parsed.status) parsed.status = normalizeStatusList(parsed.status);
  if (parsed.severity) parsed.severity = uiSeverity(parsed.severity);
  return parsed;
}

/** `Product|subproduct` is how the findings UI writes a subproduct clause. */
export function splitSubproductName(value: string): { name: string; productHint?: string } {
  const pipe = value.lastIndexOf("|");
  if (pipe <= 0) return { name: value.trim() };
  return { productHint: value.slice(0, pipe).trim(), name: value.slice(pipe + 1).trim() };
}

function queryString(url: string): string {
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? url.slice(hashAt + 1) : "";
  const hashQuery = hash.indexOf("?");
  if (hashQuery >= 0) return hash.slice(hashQuery + 1);
  try {
    return new URL(url).search.replace(/^\?/, "");
  } catch {
    return "";
  }
}

export function parseFindingsUrl(url: string): { filters: AcRecord; groupBy?: unknown } {
  const params = new URLSearchParams(queryString(url));
  const raw = params.get("filters");
  if (!raw) throw new Error("Findings URL has no filters parameter");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Findings URL filters are not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Findings URL filters must be a JSON object");
  }
  const filters = normalizeFilterIds(parsed as AcRecord);
  if (Array.isArray(filters.status)) filters.status = normalizeStatusList(filters.status.map(String));
  if (Array.isArray(filters.severity)) filters.severity = uiSeverity(filters.severity.map(String));
  let groupBy: unknown;
  const groupRaw = params.get("groupBy");
  if (groupRaw) {
    try {
      groupBy = JSON.parse(groupRaw);
    } catch {
      groupBy = groupRaw;
    }
  }
  return { filters, groupBy };
}

function normalizeFilterIds(filters: AcRecord): AcRecord {
  const out: AcRecord = { ...filters };
  for (const key of ["product", "subProduct"] as const) {
    if (!Array.isArray(out[key])) continue;
    out[key] = (out[key] as unknown[]).map((value) => {
      if (typeof value === "number") return value;
      if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
      return value;
    });
  }
  return out;
}

async function resolveProductIds(client: ArmorCodeCatalogClient, names: string[]): Promise<number[]> {
  const ids: number[] = [];
  for (const name of names) {
    const rows = listContent(await client.listProducts(name));
    const match = rows.find((row) => String(row.name).toLowerCase() === name.toLowerCase());
    if (match?.id == null) throw new Error(`No product named "${name}"`);
    ids.push(Number(match.id));
  }
  return ids;
}

async function resolveSubproductIds(
  client: ArmorCodeCatalogClient,
  names: string[],
  productIds?: number[],
): Promise<number[]> {
  const ids: number[] = [];
  let scope = productIds;
  for (const raw of names) {
    const { name, productHint } = splitSubproductName(raw);
    if (!scope?.length && productHint) scope = await resolveProductIds(client, [productHint]);
    const rows = listContent(await client.listSubproducts({ productIds: scope, search: name }));
    const exact = rows.filter((row) => String(row.name).toLowerCase() === name.toLowerCase());
    if (exact.length > 1) {
      throw new Error(`Subproduct "${raw}" matches ${exact.length} records; add a product clause`);
    }
    const match = exact[0];
    if (match?.id == null) throw new Error(`No subproduct named "${raw}"`);
    ids.push(Number(match.id));
  }
  return ids;
}

export async function aqlToFilters(
  client: ArmorCodeCatalogClient,
  parsed: ParsedAql,
): Promise<{ filters: AcRecord; warnings: string[] }> {
  const filters: AcRecord = {};
  const warnings = [...parsed.unsupported.map((clause) => `Unsupported AQL clause: ${clause}`)];
  if (parsed.status?.length) filters.status = parsed.status;
  if (parsed.severity?.length) filters.severity = parsed.severity;
  if (parsed.source?.length) filters.source = parsed.source;
  if (parsed.cves?.length) filters.cveId = parsed.cves;
  if (parsed.tags?.length) filters.tags = parsed.tags;
  const productIds = parsed.productNames.length ? await resolveProductIds(client, parsed.productNames) : undefined;
  if (productIds?.length) filters.product = productIds;
  if (parsed.subProductNames.length) {
    filters.subProduct = await resolveSubproductIds(client, parsed.subProductNames, productIds);
  }
  return { filters, warnings };
}
