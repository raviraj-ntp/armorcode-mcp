/**
 * @raviraj87/armorcode-mcp · findingDetail.ts
 * Finding detail formatting helpers.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import type { AcRecord } from "./types.js";
import { listContent } from "./utils.js";

export { listContent };

export function parseResourceInfo(description: string): Record<string, string> | null {
  const marker = ["##Resource Information", "## Resource Information"].find((m) => description.includes(m));
  if (!marker) return null;
  const block = description.slice(description.indexOf(marker));
  const info: Record<string, string> = {};
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("**") && trimmed.includes("**:")) {
      const idx = trimmed.indexOf("**:");
      if (idx >= 0) {
        const key = trimmed.slice(2, idx).trim();
        info[key] = trimmed.slice(idx + 3).trim();
      }
    }
  }
  return Object.keys(info).length ? info : null;
}

export function buildFindingDetail(finding: AcRecord): AcRecord {
  const product = (finding.product as AcRecord) ?? {};
  const subProduct = (finding.subProduct as AcRecord) ?? {};
  const environment = (finding.environment as AcRecord) ?? {};
  const source = (finding.source as AcRecord) ?? {};
  const description = String(finding.description ?? "");
  const mitigation = String(finding.mitigation ?? "");
  const resource = parseResourceInfo(description);

  const detail: AcRecord = {
    id: finding.id,
    title: finding.title,
    severity: finding.severity,
    status: finding.status,
    product: product.name,
    productId: product.id,
    subProduct: subProduct.name,
    subProductId: subProduct.id,
    environment: environment.name,
    source: source.name ?? source,
    category: finding.armorcodeCategory ?? finding.category,
    scanType: finding.scanType,
    riskScore: finding.riskScore ?? finding.findingScore,
    cve: finding.cve ?? [],
    cwes: finding.cwes ?? finding.cwe ?? [],
    component: finding.componentName,
    componentVersion: finding.componentVersion,
    foundOn: finding.foundOn ?? finding.foundOnDate,
    lastSeenDate: finding.lastSeenDate,
    toolFindingStatus: finding.toolFindingStatus,
    toolSeverity: finding.toolSeverity,
    tags: finding.tags ?? [],
    description,
    mitigation,
  };
  if (resource) detail.resourceInformation = resource;
  return detail;
}
