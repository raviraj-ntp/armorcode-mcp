export type AcRecord = Record<string, unknown>;

export type ArmorCodeCatalogClient = {
  listProducts(search?: string, pageSize?: number): Promise<unknown>;
  listSubproducts(opts?: { productIds?: number[]; search?: string }): Promise<unknown>;
};

export type FindingSearchOptions = {
  productIds?: number[];
  subproductIds?: number[];
  severity?: string[];
  status?: string[];
  sourceTools?: string[];
  cves?: string[];
  tags?: string[];
  size?: number;
  afterKey?: number;
  /** Client-side: exclude findings that already have this tag prefix */
  excludeTagPrefix?: string;
  /** Client-side: keep findings whose foundOn is within N days (matches AQL FindingAge) */
  findingAgeDays?: number;
};
