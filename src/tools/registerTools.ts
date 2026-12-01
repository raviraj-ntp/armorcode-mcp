/**
 * @raviraj87/armorcode-mcp · tools/registerTools.ts
 * MCP tool registry for ArmorCode workflows.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { proposeStatusRoute, type ArmorCodeClient } from "../client.js";
import { buildFindingDetail, listContent } from "../findingDetail.js";
import type { AcRecord } from "../types.js";
import { resolveProductId, resolveProductSubproduct, resolveSubproductId } from "../resolve.js";
import { jsonResult, resolveWriteMode, splitCsv } from "./common.js";
import { hasTagPrefix, productExploitabilityTag } from "../findingFilters.js";
import { aqlToFilters, parseAql, parseFindingsUrl } from "../query.js";

function findingsFromSearch(data: unknown): AcRecord[] {
  if (data && typeof data === "object") {
    const o = data as AcRecord;
    const nested = o.data as AcRecord | undefined;
    if (nested && Array.isArray(nested.findings)) return nested.findings as AcRecord[];
  }
  return listContent(data);
}

function summarizeFinding(f: AcRecord): AcRecord {
  const product = (f.product as AcRecord) ?? {};
  const subProduct = (f.subProduct as AcRecord) ?? {};
  const source = (f.source as AcRecord) ?? {};
  return {
    id: f.id,
    title: f.title,
    severity: f.severity,
    status: f.status,
    product: product.name,
    subProduct: subProduct.name,
    source: source.name ?? source,
    cve: f.cve,
    tags: f.tags ?? [],
    component: f.componentName,
    componentVersion: f.componentVersion,
  };
}

async function statusTransition(
  client: ArmorCodeClient,
  dryRun: boolean,
  findingId: number,
  action: string,
  apply: () => Promise<unknown>,
  newStatus: string,
  extra: AcRecord = {},
) {
  if (dryRun) {
    return jsonResult({ success: true, dry_run: true, finding_id: findingId, action, new_status: newStatus, ...extra });
  }
  const response = await apply();
  return jsonResult({ success: true, finding_id: findingId, new_status: newStatus, response, ...extra });
}

export function registerArmorCodeTools(server: McpServer, client: ArmorCodeClient): void {
  server.registerTool("armorcode_health", { title: "ArmorCode Health", description: "Verify ArmorCode API connectivity.", inputSchema: {} }, async () =>
    jsonResult(await client.listProducts("", 1)),
  );

  server.registerTool(
    "armorcode_search_findings",
    {
      title: "Search Findings",
      description:
        "Search/filter ArmorCode findings. Pass aql (status = Open AND severity IN (High,Critical) AND source = Wiz) or a findings page url; filters are read from the URL hash. Product and subproduct names in AQL are resolved to ids. Severity and excludeTagPrefix are also applied client-side. Use fetchAll=true to paginate.",
      inputSchema: {
        aql: z.string().optional(),
        url: z.string().optional(),
        productName: z.string().optional(),
        subproductName: z.string().optional(),
        severity: z.string().optional(),
        status: z.string().optional(),
        sourceTool: z.string().optional(),
        tags: z.string().optional(),
        cves: z.string().optional(),
        pageSize: z.number().int().positive().max(100).optional(),
        afterKey: z.number().int().optional(),
        fetchAll: z.boolean().optional(),
        maxPages: z.number().int().positive().max(50).optional(),
        excludeTagPrefix: z.string().optional(),
        findingAgeDays: z.number().int().positive().max(365).optional(),
      },
    },
    async ({
      aql,
      url,
      productName,
      subproductName,
      severity,
      status,
      sourceTool,
      tags,
      cves,
      pageSize,
      afterKey,
      fetchAll,
      maxPages,
      excludeTagPrefix,
      findingAgeDays,
    }) => {
      const warnings: string[] = [];
      let filters: AcRecord | undefined;
      let groupBy: unknown;
      if (url) {
        const parsed = parseFindingsUrl(url);
        filters = parsed.filters;
        groupBy = parsed.groupBy;
      }
      if (aql) {
        const resolved = await aqlToFilters(client, parseAql(aql));
        warnings.push(...resolved.warnings);
        filters = { ...(filters ?? {}), ...resolved.filters };
      }
      const { productIds, subproductIds } = await resolveProductSubproduct(client, productName ?? "", subproductName ?? "");
      const severityValues = splitCsv(severity ?? "");
      const presetSeverity = Array.isArray(filters?.severity) ? filters.severity.map(String) : [];
      const searchOpts = {
        filters,
        productIds,
        subproductIds,
        severity: severityValues ?? presetSeverity,
        status: splitCsv(status ?? ""),
        sourceTools: sourceTool ? [sourceTool] : undefined,
        tags: splitCsv(tags ?? ""),
        cves: splitCsv(cves ?? ""),
        size: pageSize ?? 50,
        afterKey,
        excludeTagPrefix: excludeTagPrefix ?? undefined,
        findingAgeDays: findingAgeDays ?? undefined,
      };
      const queryMeta = { appliedFilters: filters, groupBy, warnings };

      if (fetchAll) {
        const result = await client.searchFindingsAll({ ...searchOpts, maxPages: maxPages ?? 20, size: pageSize ?? 100 });
        const findings = result.findings.map(summarizeFinding);
        return jsonResult({
          returned: findings.length,
          pagesFetched: result.pagesFetched,
          totalFetched: result.totalFetched,
          ...queryMeta,
          findings,
        });
      }

      const data = await client.searchFindings(searchOpts);
      const findings = findingsFromSearch(data).map(summarizeFinding);
      const raw = data as AcRecord;
      const meta = (raw.data as AcRecord | undefined) ?? {};
      return jsonResult({
        returned: findings.length,
        findings,
        afterKey: meta.afterKey,
        clientFiltered: meta.clientFiltered ?? false,
        ...queryMeta,
      });
    },
  );

  server.registerTool(
    "armorcode_get_finding",
    { title: "Get Finding", description: "Full finding details by ID.", inputSchema: { findingId: z.number().int().positive() } },
    async ({ findingId }) => jsonResult(buildFindingDetail((await client.getFinding(findingId)) as AcRecord)),
  );

  server.registerTool(
    "armorcode_get_finding_events",
    { title: "Finding Events", description: "Audit events for a finding.", inputSchema: { findingId: z.number().int().positive() } },
    async ({ findingId }) => jsonResult(await client.getFindingEvents(findingId)),
  );

  const statusTool = (
    name: string,
    title: string,
    newStatus: string,
    apply: (id: number, reason: string, notes: string) => Promise<unknown>,
  ) => {
    server.registerTool(
      name,
      { title, description: `${title}. dryRun defaults true.`, inputSchema: { findingId: z.number().int().positive(), reason: z.string().optional(), notes: z.string().optional(), dryRun: z.boolean().optional() } },
      async ({ findingId, reason, notes, dryRun }) => {
        const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
        const result = await statusTransition(client, dry, findingId, name, () => apply(findingId, reason ?? "", notes ?? ""), newStatus, { notice });
        return result;
      },
    );
  };

  statusTool("armorcode_confirm_finding", "Confirm Finding", "CONFIRMED", (id, r, n) => client.confirmFinding(id, r, n));
  statusTool("armorcode_control_finding", "Control Finding", "CONTROLLED", (id, r, n) => client.controlFinding(id, r, n));
  statusTool("armorcode_accept_risk", "Accept Risk", "ACCEPTRISK", (id, r, n) => client.acceptRiskFinding(id, r, n));
  statusTool("armorcode_mark_false_positive", "False Positive", "FALSEPOSITIVE", (id, r, n) => client.falsePositiveFinding(id, r, n));
  statusTool("armorcode_reopen_finding", "Reopen Finding", "OPEN", (id, r, n) => client.openFinding(id, r, n));
  statusTool("armorcode_triage_finding", "Triage Finding", "TRIAGE", (id, r, n) => client.triageFinding(id, r, n));
  statusTool("armorcode_mitigate_finding", "Mitigate Finding", "MITIGATED", (id, r, n) => client.mitigateFinding(id, r, n));
  statusTool("armorcode_suppress_finding", "Suppress Finding", "SUPPRESSED", (id, r, n) => client.suppressFinding(id, r, n));

  server.registerTool(
    "armorcode_propose_status",
    {
      title: "Propose Status Change",
      description:
        "Propose a finding status change through ArmorCode's approval flow (PUT /api/mcp/propose) instead of applying it directly. dryRun defaults true.",
      inputSchema: {
        findingId: z.number().int().positive(),
        status: z.enum(["OPEN", "CONFIRMED", "ACCEPTRISK", "FALSEPOSITIVE", "MITIGATED", "SUPPRESSED", "TRIAGE", "IN_PROGRESS", "CONTROLLED"]),
        reason: z.string().min(1).describe("Justification for the proposed status (required)"),
        notes: z.string().min(1).describe("Detailed note supporting the proposal (required)"),
        dryRun: z.boolean().optional(),
      },
    },
    async ({ findingId, status, reason, notes, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      const payload = { finding_id: findingId, proposed_status: status, reason: reason ?? "", notes: notes ?? "", endpoint: `PUT /api/${proposeStatusRoute(status)}` };
      if (dry) return jsonResult({ success: true, dry_run: true, notice, ...payload });
      return jsonResult({ success: true, ...payload, response: await client.proposeStatus(findingId, status, reason ?? "", notes ?? "") });
    },
  );

  server.registerTool(
    "armorcode_propose_change",
    {
      title: "Propose Change",
      description:
        "Propose a non-status change through ArmorCode's approval flow. change: BLOCKED (accept-risk, reason defaults to 'Fix Unavailable'), SEVERITY (value), CATEGORY (value), DUE_DATE (value, ISO date-time), OWNER (ownerId, optional ownerName; defaults to the token owner), BASIC_INFO (productId, optional subProductId/environmentId). dryRun defaults true.",
      inputSchema: {
        findingId: z.number().int().positive(),
        change: z.enum(["BLOCKED", "SEVERITY", "CATEGORY", "DUE_DATE", "OWNER", "BASIC_INFO"]),
        value: z.string().optional(),
        ownerId: z.number().int().positive().optional(),
        ownerName: z.string().optional(),
        productId: z.number().int().positive().optional(),
        subProductId: z.number().int().positive().optional(),
        environmentId: z.number().int().positive().optional(),
        reason: z.string().optional(),
        notes: z.string().optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async ({ findingId, change, value, ownerId, ownerName, productId, subProductId, environmentId, reason, notes, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      const notesText = notes ?? "";
      let route: string;
      let body: AcRecord;

      switch (change) {
        case "BLOCKED":
          route = "propose-accept-risk";
          body = { reason: reason || "Fix Unavailable", notes: notesText };
          break;
        case "SEVERITY": {
          const severity = (value ?? "").toUpperCase();
          if (!["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN"].includes(severity)) return jsonResult({ error: "SEVERITY needs value: INFO, LOW, MEDIUM, HIGH, CRITICAL or UNKNOWN" });
          route = "propose-severity";
          body = { severity, reason: reason ?? "", notes: notesText };
          break;
        }
        case "CATEGORY":
          if (!value) return jsonResult({ error: "CATEGORY needs value" });
          route = "propose-category";
          body = { category: value, reason: reason ?? "", notes: notesText };
          break;
        case "DUE_DATE":
          if (!value || Number.isNaN(Date.parse(value))) return jsonResult({ error: "DUE_DATE needs value as ISO date-time, e.g. 2026-12-31T00:00:00Z" });
          route = "propose-due-date";
          body = { dueDate: new Date(value).toISOString(), reason: reason ?? "", notes: notesText };
          break;
        case "OWNER": {
          const me = ownerId ? undefined : ((await client.getCurrentUser()) as AcRecord);
          const id = ownerId ?? Number(me?.id);
          if (!Number.isFinite(id) || id <= 0) return jsonResult({ error: "OWNER could not resolve a user id" });
          route = "propose-assignee";
          body = { assignee: { id, name: ownerName ?? String(me?.displayName ?? "") }, reason: reason ?? "", notes: notesText };
          break;
        }
        case "BASIC_INFO":
          if (!productId) return jsonResult({ error: "BASIC_INFO needs productId" });
          route = "propose-basic-change";
          body = { productId, subProductId, environmentId, reason: reason ?? "", notes: notesText };
          break;
      }

      const payload = { finding_id: findingId, change, endpoint: `PUT /api/${route}/${findingId}`, body };
      if (dry) return jsonResult({ success: true, dry_run: true, notice, ...payload });
      return jsonResult({ success: true, ...payload, response: await client.proposeChange(findingId, route, body) });
    },
  );

  server.registerTool(
    "armorcode_block_finding",
    { title: "Block Finding", description: "Block via accept-risk (fix unavailable). dryRun defaults true.", inputSchema: { findingId: z.number().int().positive(), reason: z.string().optional(), notes: z.string().optional(), dryRun: z.boolean().optional() } },
    async ({ findingId, reason, notes, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      return statusTransition(client, dry, findingId, "block", () => client.acceptRiskFinding(findingId, reason ?? "Fix Unavailable", notes ?? ""), "BLOCKED", { notice, reason: reason ?? "Fix Unavailable" });
    },
  );

  server.registerTool(
    "armorcode_add_comment",
    { title: "Add Comment", description: "Add comment to finding. dryRun defaults true.", inputSchema: { findingId: z.number().int().positive(), note: z.string().min(1), dryRun: z.boolean().optional() } },
    async ({ findingId, note, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      if (dry) return jsonResult({ success: true, dry_run: true, notice, finding_id: findingId, note });
      return jsonResult({ success: true, finding_id: findingId, response: await client.addComment(findingId, note) });
    },
  );

  server.registerTool(
    "armorcode_add_exploitability_comment",
    { title: "Exploitability Comment", description: "Structured exploitable/notexploitable comment. dryRun defaults true.", inputSchema: { findingId: z.number().int().positive(), exploitable: z.boolean(), reason: z.string().min(1), dryRun: z.boolean().optional() } },
    async ({ findingId, exploitable, reason, dryRun }) => {
      const label = exploitable ? "exploitable" : "notexploitable";
      const comment = `${label}\nreason: ${reason}`;
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      if (dry) return jsonResult({ success: true, dry_run: true, notice, finding_id: findingId, comment });
      return jsonResult({ success: true, finding_id: findingId, comment, response: await client.addComment(findingId, comment) });
    },
  );

  server.registerTool(
    "armorcode_add_finding_tags",
    {
      title: "Add Finding Tags",
      description: "Add/remove finding tags only (no comment). For exploitability triage use armorcode_set_product_exploitability. dryRun defaults true.",
      inputSchema: {
        findingId: z.number().int().positive(),
        tags: z.string().min(1),
        removeTags: z.string().optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async ({ findingId, tags, removeTags, dryRun }) => {
      const added = splitCsv(tags) ?? [];
      const removed = splitCsv(removeTags ?? "") ?? [];
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      const payload = { finding_id: findingId, added, removed };
      if (dry) return jsonResult({ success: true, dry_run: true, notice, ...payload });
      return jsonResult({ success: true, ...payload, response: await client.updateFindingTags(findingId, { added, removed }) });
    },
  );

  server.registerTool(
    "armorcode_set_product_exploitability",
    {
      title: "Set Product Exploitability",
      description:
        "Triage exploitability: adds comment first, then product_exploitability tag. dryRun defaults true.",
      inputSchema: {
        findingId: z.number().int().positive(),
        exploitable: z.boolean(),
        reason: z.string().min(1),
        dryRun: z.boolean().optional(),
      },
    },
    async ({ findingId, exploitable, reason, dryRun }) => {
      const tag = productExploitabilityTag(exploitable);
      const label = exploitable ? "exploitable" : "notexploitable";
      const comment = `${label}\nreason: ${reason}`;
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      const payload = { finding_id: findingId, exploitable, tag, comment };
      if (dry) return jsonResult({ success: true, dry_run: true, notice, ...payload });
      return jsonResult({ success: true, ...payload, response: await client.setProductExploitability(findingId, exploitable, reason) });
    },
  );

  server.registerTool(
    "armorcode_bulk_set_product_exploitability",
    {
      title: "Bulk Set Product Exploitability",
      description:
        "Triage multiple findings: comment first, then product_exploitability tag per finding. dryRun defaults true.",
      inputSchema: {
        productName: z.string().min(1),
        subproductName: z.string().optional(),
        severity: z.string().optional(),
        status: z.string().optional().default("OPEN"),
        findingAgeDays: z.number().int().positive().max(365).optional().default(30),
        exploitable: z.boolean().optional().default(false),
        reason: z.string().min(1),
        maxFindings: z.number().int().positive().max(200).optional().default(50),
        dryRun: z.boolean().optional(),
      },
    },
    async ({ productName, subproductName, severity, status, findingAgeDays, exploitable, reason, maxFindings, dryRun }) => {
      const { productIds, subproductIds } = await resolveProductSubproduct(client, productName, subproductName ?? "");
      const { findings, pagesFetched, totalFetched } = await client.searchFindingsAll({
        productIds,
        subproductIds,
        status: splitCsv(status ?? "OPEN"),
        severity: splitCsv(severity ?? "CRITICAL,HIGH"),
        excludeTagPrefix: "product_exploitability",
        findingAgeDays: findingAgeDays ?? 30,
        maxPages: 20,
        size: 100,
      });
      const targets = findings.slice(0, maxFindings ?? 50);
      const tag = productExploitabilityTag(exploitable ?? false);
      const label = exploitable ? "exploitable" : "notexploitable";
      const comment = `${label}\nreason: ${reason}`;
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);

      const planned = targets.map((f) => ({
        id: f.id,
        severity: f.severity,
        title: String(f.title ?? "").slice(0, 100),
        component: f.componentName,
        alreadyTagged: hasTagPrefix(f.tags, "product_exploitability"),
        tag,
        comment,
      }));

      if (dry) {
        return jsonResult({
          success: true,
          dry_run: true,
          notice,
          matched: findings.length,
          pagesFetched,
          totalFetched,
          planned_count: planned.length,
          planned,
        });
      }

      const results: AcRecord[] = [];
      for (const f of targets) {
        try {
          const response = await client.setProductExploitability(Number(f.id), exploitable ?? false, reason);
          results.push({ id: f.id, success: true, response });
        } catch (err) {
          results.push({ id: f.id, success: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return jsonResult({ success: true, matched: findings.length, applied: results.length, results });
    },
  );

  server.registerTool(
    "armorcode_update_finding_severity",
    { title: "Update Severity", description: "Update finding severity. dryRun defaults true.", inputSchema: { findingId: z.number().int().positive(), severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"]), reason: z.string().optional(), notes: z.string().optional(), dryRun: z.boolean().optional() } },
    async ({ findingId, severity, reason, notes, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      if (dry) return jsonResult({ success: true, dry_run: true, notice, finding_id: findingId, new_severity: severity });
      return jsonResult({ success: true, finding_id: findingId, new_severity: severity, response: await client.updateSeverity(findingId, severity, reason ?? "", notes ?? "") });
    },
  );

  server.registerTool(
    "armorcode_get_findings_stats",
    { title: "Findings Stats", description: "Finding counts by severity/status.", inputSchema: { productName: z.string().optional(), subproductName: z.string().optional(), severity: z.string().optional(), status: z.string().optional(), sourceTool: z.string().optional() } },
    async (args) => {
      const { productIds, subproductIds } = await resolveProductSubproduct(client, args.productName ?? "", args.subproductName ?? "");
      return jsonResult(await client.getFindingStats({ productIds, subproductIds, severity: splitCsv(args.severity ?? ""), status: splitCsv(args.status ?? ""), sourceTools: args.sourceTool ? [args.sourceTool] : undefined }));
    },
  );

  server.registerTool(
    "armorcode_get_severity_stats",
    { title: "Severity Stats", description: "Severity breakdown for product/subproduct.", inputSchema: { productName: z.string().optional(), subproductName: z.string().optional() } },
    async ({ productName, subproductName }) => {
      const { productIds, subproductIds } = await resolveProductSubproduct(client, productName ?? "", subproductName ?? "");
      return jsonResult(await client.getSeverityStats(productIds, subproductIds));
    },
  );

  server.registerTool(
    "armorcode_list_products",
    { title: "List Products", description: "List ArmorCode products/groups.", inputSchema: { search: z.string().optional() } },
    async ({ search }) => jsonResult(await client.listProducts(search ?? "")),
  );

  server.registerTool(
    "armorcode_list_subproducts",
    { title: "List Subproducts", description: "List subproducts, optionally by product.", inputSchema: { productName: z.string().optional(), search: z.string().optional() } },
    async ({ productName, search }) => {
      const { productIds } = await resolveProductSubproduct(client, productName ?? "");
      return jsonResult(await client.listSubproducts({ productIds, search: search ?? "" }));
    },
  );

  server.registerTool(
    "armorcode_get_product_risk_score",
    { title: "Product Risk Score", description: "Risk score for a product by name.", inputSchema: { productName: z.string().min(1), environment: z.string().optional() } },
    async ({ productName, environment }) => {
      const productId = await resolveProductId(client, productName);
      if (!productId) return jsonResult({ error: `Product '${productName}' not found` });
      return jsonResult(await client.getProductRiskScore(productId, environment ?? ""));
    },
  );

  server.registerTool(
    "armorcode_get_subproduct_risk_score",
    { title: "Subproduct Risk Score", description: "Risk score for a subproduct.", inputSchema: { subproductName: z.string().min(1), productName: z.string().optional(), environment: z.string().optional() } },
    async ({ subproductName, productName, environment }) => {
      const subproductId = await resolveSubproductId(client, subproductName, productName ?? "");
      if (!subproductId) return jsonResult({ error: `Subproduct '${subproductName}' not found` });
      return jsonResult(await client.getSubproductRiskScore(subproductId, environment ?? ""));
    },
  );

  server.registerTool(
    "armorcode_get_all_product_risk_scores",
    { title: "All Product Risk Scores", description: "Risk scores for all products.", inputSchema: { environment: z.string().optional() } },
    async ({ environment }) => jsonResult(await client.getAllProductRiskScores(environment ?? "")),
  );

  server.registerTool(
    "armorcode_list_scans",
    { title: "List Scans", description: "List security scans with filters.", inputSchema: { productName: z.string().optional(), subproductName: z.string().optional(), toolName: z.string().optional(), environment: z.string().optional(), scanStatus: z.string().optional(), pageSize: z.number().int().positive().max(100).optional() } },
    async ({ productName, subproductName, toolName, environment, scanStatus, pageSize }) => {
      const { productIds, subproductIds } = await resolveProductSubproduct(client, productName ?? "", subproductName ?? "");
      return jsonResult(await client.listScans({
        productIds,
        subproductIds,
        toolNames: toolName ? [toolName] : undefined,
        environmentNames: environment ? [environment] : undefined,
        scanStatuses: splitCsv(scanStatus ?? ""),
        size: pageSize ?? 20,
      }));
    },
  );

  server.registerTool(
    "armorcode_get_scan",
    { title: "Get Scan", description: "Scan details by ID.", inputSchema: { scanId: z.number().int().positive() } },
    async ({ scanId }) => jsonResult(await client.getScan(scanId)),
  );

  server.registerTool(
    "armorcode_execute_scan",
    { title: "Execute Scan", description: "Trigger scan for subproduct. dryRun defaults true.", inputSchema: { subproductName: z.string().min(1), toolName: z.string().min(1), environment: z.string().min(1), productName: z.string().optional(), dryRun: z.boolean().optional() } },
    async ({ subproductName, toolName, environment, productName, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      const subproductId = await resolveSubproductId(client, subproductName, productName ?? "");
      if (!subproductId) return jsonResult({ error: `Subproduct '${subproductName}' not found` });
      if (dry) return jsonResult({ success: true, dry_run: true, notice, subproduct_id: subproductId, tool: toolName, environment });
      return jsonResult({ success: true, response: await client.executeScan(subproductId, toolName, environment) });
    },
  );

  server.registerTool(
    "armorcode_list_exceptions",
    { title: "List Exceptions", description: "Open risk register exceptions.", inputSchema: {} },
    async () => {
      const result = await client.listOpenExceptions();
      const items = Array.isArray(result) ? result : listContent(result);
      return jsonResult({ total: items.length, exceptions: items });
    },
  );

  server.registerTool(
    "armorcode_get_exception",
    { title: "Get Exception", description: "Exception details by ID.", inputSchema: { exceptionId: z.number().int().positive() } },
    async ({ exceptionId }) => jsonResult(await client.getException(exceptionId)),
  );

  server.registerTool(
    "armorcode_create_exception",
    { title: "Create Exception", description: "Create risk register exception. dryRun defaults true.", inputSchema: { name: z.string().min(1), description: z.string().min(1), startDate: z.string().min(1), endDate: z.string().min(1), productName: z.string().min(1), reasons: z.string().optional(), subproductName: z.string().optional(), environment: z.string().optional(), dryRun: z.boolean().optional() } },
    async (args) => {
      const { dryRun: dry, notice } = resolveWriteMode(args.dryRun, client.writeEnabled);
      const productId = await resolveProductId(client, args.productName);
      if (!productId) return jsonResult({ error: `Product '${args.productName}' not found` });
      let subproductIds: number[] | undefined;
      if (args.subproductName) {
        const spId = await resolveSubproductId(client, args.subproductName, args.productName);
        if (spId) subproductIds = [spId];
      }
      const payload = { name: args.name, description: args.description, startDate: args.startDate, endDate: args.endDate, productId, reasons: splitCsv(args.reasons ?? "Fix Unavailable"), subproductIds, environmentName: args.environment };
      if (dry) return jsonResult({ success: true, dry_run: true, notice, payload });
      return jsonResult({ success: true, exception: await client.createException({ ...payload, reasons: payload.reasons ?? ["Fix Unavailable"] }) });
    },
  );

  server.registerTool(
    "armorcode_trigger_scan_pull",
    { title: "Trigger Scan Pull", description: "Create temporary scheduler for PULL tools (e.g. Black Duck). dryRun defaults true.", inputSchema: { toolName: z.string().min(1), productName: z.string().min(1), subproductName: z.string().min(1), environment: z.string().optional(), dryRun: z.boolean().optional() } },
    async ({ toolName, productName, subproductName, environment, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      const productId = await resolveProductId(client, productName);
      if (!productId) return jsonResult({ error: `Product '${productName}' not found` });
      const subproductId = await resolveSubproductId(client, subproductName, productName);
      if (!subproductId) return jsonResult({ error: `Subproduct '${subproductName}' not found` });
      const envs = (await client.listEnvironments(subproductId)) as AcRecord[];
      const envList = Array.isArray(envs) ? envs : listContent(envs);
      const envName = environment ?? "Production";
      const envMatch = envList.find((e) => String(e.name).toLowerCase() === envName.toLowerCase());
      const envId = envMatch?.id != null ? Number(envMatch.id) : envList[0]?.id != null ? Number(envList[0].id) : undefined;
      const startTime = new Date(Date.now() + 60_000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "UTC" });
      if (dry) {
        return jsonResult({ success: true, dry_run: true, notice, tool: toolName, product_id: productId, subproduct_id: subproductId, environment_id: envId, start_time_utc: startTime });
      }
      await client.createToolScheduler({ toolName, productId, subproductId, environmentId: envId, startTime, timezone: "UTC", fromDate: new Date().toISOString() });
      const schedulers = await client.listToolSchedulers(toolName);
      const list = listContent(schedulers);
      const scheduler = list.find((s) => s.product === productId && s.subProduct === subproductId);
      return jsonResult({ success: true, scheduler_id: scheduler?.id, message: "Scan pull scheduler created. Use armorcode_list_scan_schedulers and armorcode_delete_scan_scheduler to clean up." });
    },
  );

  server.registerTool(
    "armorcode_list_scan_schedulers",
    { title: "List Scan Schedulers", description: "Schedulers for a security tool.", inputSchema: { toolName: z.string().min(1) } },
    async ({ toolName }) => {
      const schedulers = await client.listToolSchedulers(toolName);
      const defaultSchedule = await client.getDefaultToolScheduler(toolName);
      return jsonResult({ custom_schedulers: listContent(schedulers), default_schedule: defaultSchedule });
    },
  );

  server.registerTool(
    "armorcode_delete_scan_scheduler",
    { title: "Delete Scan Scheduler", description: "Delete scheduler config. dryRun defaults true.", inputSchema: { schedulerId: z.number().int().positive(), dryRun: z.boolean().optional() } },
    async ({ schedulerId, dryRun }) => {
      const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
      if (dry) return jsonResult({ success: true, dry_run: true, notice, scheduler_id: schedulerId });
      return jsonResult({ success: true, scheduler_id: schedulerId, response: await client.deleteToolScheduler(schedulerId) });
    },
  );

  server.registerTool(
    "armorcode_release_gate_status",
    { title: "Release Gate Status", description: "Check ArmorCode release gate (/client/build).", inputSchema: { product: z.string().min(1), subProducts: z.array(z.string().min(1)).min(1), env: z.string().min(1) } },
    async ({ product, subProducts, env }) => jsonResult(await client.releaseGateStatus({ product, subProducts, env })),
  );

  server.registerTool(
    "armorcode_api",
    { title: "ArmorCode API", description: "Escape hatch for any ArmorCode REST path.", inputSchema: { method: z.enum(["GET", "POST", "PUT", "DELETE"]), path: z.string().min(1), body: z.record(z.unknown()).optional(), dryRun: z.boolean().optional() } },
    async ({ method, path, body, dryRun }) => {
      const readOnlyPost = method === "POST" && /^\/api\/findings\b/i.test(path);
      if (method !== "GET" && !readOnlyPost) {
        const { dryRun: dry, notice } = resolveWriteMode(dryRun, client.writeEnabled);
        if (dry) return jsonResult({ dry_run: true, notice, method, path, body });
      }
      switch (method) {
        case "GET":
          return jsonResult(await client.get(path));
        case "POST":
          return jsonResult(await client.post(path, body));
        case "PUT":
          return jsonResult(await client.put(path, body));
        case "DELETE":
          return jsonResult(await client.delete(path));
      }
    },
  );
}
