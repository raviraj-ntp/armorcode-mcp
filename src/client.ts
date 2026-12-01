/**
 * @raviraj87/armorcode-mcp · client.ts
 * ArmorCode REST API client.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import fetch, { type RequestInit } from "node-fetch";
import type { ArmorCodeConfig } from "./config.js";
import type { AcRecord, FindingSearchOptions } from "./types.js";
import {
  computeStats,
  matchesFindingFilters,
  normalizeStatusList,
  productExploitabilityTag,
} from "./findingFilters.js";

type QueryValue = string | number | boolean | string[] | number[] | undefined;
type QueryParams = Record<string, QueryValue>;

/** Per-status propose routes, matching the UI's request shape (see /api/propose-*). */
const PROPOSE_STATUS_ROUTES: Record<string, string> = {
  OPEN: "propose-open",
  CONFIRMED: "propose-confirmed",
  ACCEPTRISK: "propose-accept-risk",
  FALSEPOSITIVE: "propose-false-positive",
  MITIGATED: "propose-mitigated",
  SUPPRESSED: "propose-suppressed",
  TRIAGE: "propose-triage",
  IN_PROGRESS: "propose-InProgress",
  CONTROLLED: "propose-controlled",
};

export function proposeStatusRoute(status: string): string {
  const route = PROPOSE_STATUS_ROUTES[status.toUpperCase()];
  if (!route) throw new Error(`No propose route for status ${status}`);
  return route;
}

export class ArmorCodeClient {
  constructor(private readonly config: ArmorCodeConfig) {}

  get writeEnabled(): boolean {
    return this.config.writeEnabled;
  }

  async get(path: string, query?: QueryParams): Promise<unknown> {
    const url = new URL(this.path(path), this.config.url);
    this.applyQuery(url, query);
    return this.request("GET", url.toString());
  }

  async post(path: string, body?: AcRecord, query?: QueryParams): Promise<unknown> {
    const url = new URL(this.path(path), this.config.url);
    this.applyQuery(url, query);
    return this.request("POST", url.toString(), body);
  }

  async put(path: string, body?: AcRecord): Promise<unknown> {
    return this.request("PUT", `${this.config.url}${this.path(path)}`, body);
  }

  async delete(path: string): Promise<unknown> {
    return this.request("DELETE", `${this.config.url}${this.path(path)}`);
  }

  // --- Findings ---

  async searchFindings(opts: FindingSearchOptions = {}): Promise<unknown> {
    const filters: AcRecord = { ...(opts.filters ?? {}) };
    if (opts.productIds?.length) filters.product = opts.productIds;
    if (opts.subproductIds?.length) filters.subProduct = opts.subproductIds;
    // Severity server-side filter is unreliable on many tenants — applied client-side below.
    if (opts.status?.length) filters.status = normalizeStatusList(opts.status);
    if (opts.sourceTools?.length) filters.toolSource = opts.sourceTools;
    if (opts.cves?.length) filters.cveId = opts.cves;
    if (opts.tags?.length) filters.tags = opts.tags;

    const url = new URL("/api/findings", this.config.url);
    url.searchParams.set("size", String(opts.size ?? 50));
    if (opts.afterKey != null) url.searchParams.set("afterKey", String(opts.afterKey));

    const raw = await this.request("POST", url.toString(), { filters });
    const clientFilter =
      opts.severity?.length || opts.excludeTagPrefix || opts.findingAgeDays != null
        ? {
            severity: opts.severity,
            excludeTagPrefix: opts.excludeTagPrefix,
            findingAgeDays: opts.findingAgeDays,
          }
        : undefined;
    if (!clientFilter) return raw;

    const data = (raw as AcRecord)?.data as AcRecord | undefined;
    const findings = Array.isArray(data?.findings) ? (data.findings as AcRecord[]) : [];
    const filtered = findings.filter((f) => matchesFindingFilters(f, clientFilter));
    return {
      ...(raw as AcRecord),
      data: { ...data, findings: filtered, clientFiltered: true },
    };
  }

  async searchFindingsAll(
    opts: FindingSearchOptions & { maxPages?: number } = {},
  ): Promise<{ findings: AcRecord[]; pagesFetched: number; totalFetched: number; afterKey: number | null }> {
    const maxPages = opts.maxPages ?? 20;
    const clientFilter =
      opts.severity?.length || opts.excludeTagPrefix || opts.findingAgeDays != null
        ? {
            severity: opts.severity,
            excludeTagPrefix: opts.excludeTagPrefix,
            findingAgeDays: opts.findingAgeDays,
          }
        : undefined;
    const apiOpts: FindingSearchOptions = { ...opts };
    delete (apiOpts as AcRecord).maxPages;
    if (clientFilter) {
      apiOpts.severity = undefined;
      apiOpts.excludeTagPrefix = undefined;
      apiOpts.findingAgeDays = undefined;
    }

    const all: AcRecord[] = [];
    let afterKey = opts.afterKey;
    let pagesFetched = 0;

    for (let page = 0; page < maxPages; page++) {
      const raw = await this.searchFindings({ ...apiOpts, afterKey, size: opts.size ?? 100 });
      const data = (raw as AcRecord)?.data as AcRecord | undefined;
      const batch = Array.isArray(data?.findings) ? (data.findings as AcRecord[]) : [];
      pagesFetched += 1;
      if (!batch.length) break;
      all.push(...batch);
      const next = data?.afterKey;
      if (next == null || next === -1) break;
      afterKey = Number(next);
    }

    const findings = clientFilter ? all.filter((f) => matchesFindingFilters(f, clientFilter)) : all;
    return { findings, pagesFetched, totalFetched: all.length, afterKey: afterKey ?? null };
  }

  async getFinding(findingId: number): Promise<unknown> {
    return this.get(`/user/findings/${findingId}`);
  }

  async getFindingEvents(findingId: number): Promise<unknown> {
    return this.get(`/user/findings/${findingId}/events`);
  }

  private statusBody(reason = "", notes = ""): AcRecord {
    const body: AcRecord = {};
    if (reason) body.reason = reason;
    if (notes) body.notes = notes;
    return body;
  }

  async confirmFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/confirm/${findingId}`, this.statusBody(reason, notes));
  }

  async controlFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/controlled/${findingId}`, this.statusBody(reason, notes));
  }

  async acceptRiskFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/accept-risk/${findingId}`, this.statusBody(reason, notes));
  }

  async openFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/reopen/${findingId}`, this.statusBody(reason, notes));
  }

  async falsePositiveFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/false-positive/${findingId}`, this.statusBody(reason, notes));
  }

  async triageFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/triage/${findingId}`, this.statusBody(reason, notes));
  }

  async inProgressFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/inProgress/${findingId}`, this.statusBody(reason, notes));
  }

  async suppressFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/suppressed/${findingId}`, this.statusBody(reason, notes));
  }

  async mitigateFinding(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/mitigated/${findingId}`, this.statusBody(reason, notes));
  }

  async bulkConfirm(findingIds: number[], reason = "", notes = ""): Promise<unknown> {
    return this.put("/user/findings/bulk/confirm", { ...this.statusBody(reason, notes), findingIds });
  }

  async bulkReopen(findingIds: number[], reason = "", notes = ""): Promise<unknown> {
    return this.put("/user/findings/bulk/reopen", { ...this.statusBody(reason, notes), findingIds });
  }

  async bulkAcceptRisk(findingIds: number[], reason = "", notes = ""): Promise<unknown> {
    return this.put("/user/findings/bulk/accept-risk", { ...this.statusBody(reason, notes), findingIds });
  }

  async bulkFalsePositive(findingIds: number[], reason = "", notes = ""): Promise<unknown> {
    return this.put("/user/findings/bulk/false-positive", { ...this.statusBody(reason, notes), findingIds });
  }

  /** Routes a status change through ArmorCode's approval flow instead of applying it directly. */
  async proposeStatus(findingId: number, status: string, reason = "", notes = ""): Promise<unknown> {
    const route = proposeStatusRoute(status);
    return this.put(`/api/${route}`, {
      findingFilterRequest: { filters: { id_term: [findingId] }, ignoreMitigated: null },
      reason,
      notes,
      unSupress: false,
    });
  }

  /** Profile of the token owner (id, email, displayName). */
  async getCurrentUser(): Promise<unknown> {
    return this.get("/user/details");
  }

  /** Posts a proposal to a per-field propose route, e.g. propose-severity or propose-accept-risk. */
  async proposeChange(findingId: number, route: string, body: AcRecord): Promise<unknown> {
    return this.put(`/api/${route}/${findingId}`, body);
  }

  async addComment(findingId: number, note: string): Promise<unknown> {
    return this.post(`/user/findings/${findingId}/comment`, {
      note,
      markdownText: note,
      isManualComment: true,
    });
  }

  async updateFindingTags(
    findingId: number,
    opts: { added?: string[]; removed?: string[] },
  ): Promise<unknown> {
    const findingTags = this.buildFindingTagsPayload(opts);
    return this.put("/user/findings/findingTags", {
      findingTags,
      findingIds: [findingId],
    });
  }

  async bulkUpdateFindingTags(
    findingIds: number[],
    opts: { added?: string[]; removed?: string[] },
  ): Promise<unknown> {
    const findingTags = this.buildFindingTagsPayload(opts);
    const results: unknown[] = [];
    for (const findingId of findingIds) {
      results.push(
        await this.put("/user/findings/findingTags", { findingTags, findingIds: [findingId] }),
      );
    }
    return { findingIds, results };
  }

  /** ArmorCode PUT /user/findings/findingTags expects tags to set, not the full tag list. */
  private buildFindingTagsPayload(opts: { added?: string[]; removed?: string[] }): string[] {
    const tags = [...(opts.added ?? [])];
    for (const raw of opts.removed ?? []) {
      const key = raw.includes(":") ? raw.slice(0, raw.indexOf(":")) : raw;
      const clear = key ? `${key}:` : raw;
      if (!tags.some((t) => t === raw || t.startsWith(clear))) tags.push(clear);
    }
    return tags;
  }

  /** Comment first, then tag — ArmorCode triage order. */
  async setProductExploitability(
    findingId: number,
    exploitable: boolean,
    reason: string,
  ): Promise<{ comment: unknown; tags: unknown }> {
    const label = exploitable ? "exploitable" : "notexploitable";
    const comment = `${label}\nreason: ${reason}`;
    const commentResult = await this.addComment(findingId, comment);
    const tag = productExploitabilityTag(exploitable);
    const tags = await this.updateFindingTags(findingId, { added: [tag] });
    return { comment: commentResult, tags };
  }

  async updateSeverity(findingId: number, severity: string, reason = "", notes = ""): Promise<unknown> {
    const body: AcRecord = { severity: severity.toUpperCase() };
    if (reason) body.reason = reason;
    if (notes) body.notes = notes;
    return this.put(`/user/findings/severity/${findingId}`, body);
  }

  async bulkUpdateSeverity(findingIds: number[], severity: string, reason = "", notes = ""): Promise<unknown> {
    const body: AcRecord = { findingIds, approved: true, severity: severity.toUpperCase() };
    if (reason) body.reason = reason;
    if (notes) body.notes = notes;
    return this.put("/api/approve-reject/severity", body);
  }

  async assignFindingToException(findingId: number, reason = "", notes = ""): Promise<unknown> {
    return this.put(`/user/findings/update-risk-register/${findingId}`, this.statusBody(reason, notes));
  }

  // --- Stats ---

  async getFindingStats(opts: {
    productIds?: number[];
    subproductIds?: number[];
    severity?: string[];
    status?: string[];
    sourceTools?: string[];
  }): Promise<unknown> {
    try {
      const filters: AcRecord = {};
      if (opts.productIds?.length) filters.product = opts.productIds;
      if (opts.subproductIds?.length) filters.subProduct = opts.subproductIds;
      if (opts.status?.length) filters.status = normalizeStatusList(opts.status);
      if (opts.sourceTools?.length) filters.source = opts.sourceTools;
      return await this.post("/api/businessunits/dashboard/findingStats", { filters, aggField: "severity" });
    } catch (err) {
      const { findings } = await this.searchFindingsAll({
        productIds: opts.productIds,
        subproductIds: opts.subproductIds,
        severity: opts.severity,
        status: opts.status,
        sourceTools: opts.sourceTools,
        maxPages: 20,
        size: 100,
      });
      return {
        ...computeStats(findings),
        fallback: true,
        dashboardError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getSeverityStats(productIds?: number[], subproductIds?: number[]): Promise<unknown> {
    try {
      const filters: AcRecord = {};
      if (productIds?.length) filters.product = productIds;
      if (subproductIds?.length) filters.subProduct = subproductIds;
      return await this.post("/api/businessunits/dashboard/findingStats/severity-stats", { filters });
    } catch (err) {
      const { findings } = await this.searchFindingsAll({
        productIds,
        subproductIds,
        maxPages: 20,
        size: 100,
      });
      return {
        ...computeStats(findings),
        fallback: true,
        dashboardError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // --- Products ---

  async listProducts(search = "", pageSize = 100): Promise<unknown> {
    const body: AcRecord = { pageSize, pageNumber: 0, calculateRisk: true };
    if (search) body.search = search;
    return this.post("/api/product/short", body);
  }

  async listSubproducts(opts: { productIds?: number[]; search?: string } = {}): Promise<unknown> {
    const body: AcRecord = {};
    if (opts.productIds?.length) body.productIds = opts.productIds;
    if (opts.search) body.search = opts.search;
    return this.post("/api/sub-product/name-id", body);
  }

  async createSubproduct(productId: number, name: string, description = ""): Promise<unknown> {
    const body: AcRecord = { name, product: { id: productId } };
    if (description) body.description = description;
    return this.post("/api/sub-product", body);
  }

  // --- Risk ---

  async getAllProductRiskScores(environmentName = ""): Promise<unknown> {
    return this.get("/compliance/product-risks", environmentName ? { environmentName } : undefined);
  }

  async getProductRiskScore(productId: number, environmentName = ""): Promise<unknown> {
    return this.get(`/compliance/product-risk/${productId}`, environmentName ? { environmentName } : undefined);
  }

  async getSubproductRiskScore(subproductId: number, environmentName = ""): Promise<unknown> {
    return this.get(`/compliance/subproduct-risks/${subproductId}`, environmentName ? { environmentName } : undefined);
  }

  // --- Environments ---

  async listEnvironments(subproductId: number): Promise<unknown> {
    return this.get("/user/environment/elastic/short", { subProductId: subproductId });
  }

  // --- Scans ---

  async listScans(opts: {
    productIds?: number[];
    subproductIds?: number[];
    environmentNames?: string[];
    toolNames?: string[];
    scanStatuses?: string[];
    scanTypes?: string[];
    triggerBy?: string[];
    page?: number;
    size?: number;
    sort?: string;
  } = {}): Promise<unknown> {
    return this.get("/v2/scans", {
      page: opts.page ?? 0,
      size: opts.size ?? 20,
      sort: opts.sort ?? "createdAt,desc",
      productIds: opts.productIds,
      subProductIds: opts.subproductIds,
      environmentNames: opts.environmentNames,
      toolNames: opts.toolNames,
      scanStatuses: opts.scanStatuses?.map((s) => s.toUpperCase()),
      scanTypes: opts.scanTypes,
      triggerBy: opts.triggerBy,
    });
  }

  async getScan(scanId: number): Promise<unknown> {
    return this.get(`/api/scans/${scanId}`);
  }

  async executeScan(subproductId: number, toolName: string, environmentName: string): Promise<unknown> {
    const url = new URL(`/api/sub-product/${subproductId}/execute-scan`, this.config.url);
    url.searchParams.set("toolName", toolName);
    url.searchParams.set("environmentName", environmentName);
    return this.request("POST", url.toString());
  }

  async executeScanForFinding(findingId: number): Promise<unknown> {
    return this.post(`/user/findings/${findingId}/execute-scan`);
  }

  // --- Exceptions ---

  async listOpenExceptions(): Promise<unknown> {
    return this.get("/api/risk-register/open");
  }

  async getException(exceptionId: number): Promise<unknown> {
    return this.get(`/api/risk-register/${exceptionId}`);
  }

  async createException(opts: {
    name: string;
    description: string;
    startDate: string;
    endDate: string;
    productId: number;
    reasons?: string[];
    subproductIds?: number[];
    environmentName?: string;
    autoAddFindings?: boolean;
  }): Promise<unknown> {
    const scope: AcRecord = { productId: opts.productId };
    if (opts.subproductIds?.length) scope.subProductIds = opts.subproductIds;
    if (opts.environmentName) scope.environmentName = opts.environmentName;
    if (opts.autoAddFindings) scope.autoAddInScopeFinding = true;
    const body: AcRecord = {
      name: opts.name,
      description: opts.description,
      startDate: opts.startDate,
      endDate: opts.endDate,
      scope,
    };
    if (opts.reasons?.length) body.reasons = opts.reasons;
    return this.post("/api/risk-register", body);
  }

  // --- Schedulers ---

  async listToolSchedulers(toolName: string): Promise<unknown> {
    return this.get(`/user/tools/scheduler/${encodeURIComponent(toolName)}`);
  }

  async getDefaultToolScheduler(toolName: string): Promise<unknown> {
    return this.get(`/user/tools/scheduler/default/${encodeURIComponent(toolName)}`);
  }

  async createToolScheduler(opts: {
    toolName: string;
    productId?: number;
    subproductId?: number;
    environmentId?: number;
    startTime?: string;
    timezone?: string;
    interval?: number;
    frequencyUnit?: string;
    enabled?: boolean;
    fromDate?: string;
  }): Promise<unknown> {
    const body: AcRecord = {
      toolName: opts.toolName,
      timezone: opts.timezone ?? "UTC",
      interval: Math.max(opts.interval ?? 900000, 900000),
      frequencyUnit: opts.frequencyUnit ?? "MINUTES",
      markInactiveAfter: 1,
      enabled: opts.enabled ?? true,
    };
    if (opts.productId) body.product = opts.productId;
    if (opts.subproductId) body.subProduct = opts.subproductId;
    if (opts.environmentId) body.environment = opts.environmentId;
    if (opts.startTime) body.startTime = opts.startTime;
    if (opts.fromDate) body.fromDate = opts.fromDate;
    return this.post("/user/tools/scheduler", body);
  }

  async deleteToolScheduler(configId: number): Promise<unknown> {
    return this.delete(`/user/tools/scheduler/${configId}`);
  }

  // --- Release gate ---

  async releaseGateStatus(opts: {
    product: string;
    subProducts: string[];
    env: string;
    jobName?: string;
    buildNumber?: string;
  }): Promise<unknown> {
    const body = JSON.stringify({
      product: opts.product,
      subProducts: opts.subProducts,
      env: opts.env,
      jobName: opts.jobName ?? "mcp-check",
      buildNumber: opts.buildNumber ?? "1",
      current: "1",
      end: "1",
      jobURL: "",
    });
    return this.request("POST", `${this.config.url}/client/build`, undefined, body);
  }

  // --- HTTP ---

  private path(p: string): string {
    if (p.startsWith("http")) return new URL(p).pathname + new URL(p).search;
    return p.startsWith("/") ? p : `/${p}`;
  }

  private applyQuery(url: URL, query?: QueryParams): void {
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) url.searchParams.append(key, String(item));
      } else {
        url.searchParams.set(key, String(value));
      }
    }
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config.apiToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
  }

  private async request(method: string, url: string, body?: AcRecord, rawBody?: string): Promise<unknown> {
    const init: RequestInit = { method, headers: this.headers() };
    if (rawBody !== undefined) init.body = rawBody;
    else if (body !== undefined) init.body = JSON.stringify(body);

    const resp = await fetch(url, init);
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`ArmorCode API ${resp.status}: ${text.slice(0, 500)}`);
    }
    const contentType = resp.headers.get("content-type") ?? "";
    if (!resp.headers.get("content-length") && resp.status === 204) {
      return { status: "ok", http_code: resp.status };
    }
    const text = await resp.text();
    if (!text) return { status: "ok", http_code: resp.status, message: "" };
    if (contentType.includes("application/json")) return JSON.parse(text);
    return { status: "ok", message: text };
  }
}
