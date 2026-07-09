/**
 * @raviraj87/armorcode-mcp · resolve.ts
 * Product and subproduct name resolution helpers.
 *
 * Copyright (c) 2026 Ravi Raj · MIT License · see LICENSE
 */

import type { ArmorCodeCatalogClient } from "./types.js";
import { listContent } from "./utils.js";

export async function resolveProductSubproduct(
  client: ArmorCodeCatalogClient,
  productName = "",
  subproductName = "",
): Promise<{ productIds?: number[]; subproductIds?: number[] }> {
  let productIds: number[] | undefined;
  if (productName) {
    const products = await client.listProducts(productName);
    const content = listContent(products);
    const match = content.find((p) => String(p.name).toLowerCase() === productName.toLowerCase());
    if (match?.id != null) productIds = [Number(match.id)];
    else if (content[0]?.id != null) productIds = [Number(content[0].id)];
  }

  let subproductIds: number[] | undefined;
  if (subproductName) {
    const subproducts = await client.listSubproducts({ productIds, search: subproductName });
    const spList = listContent(subproducts);
    const match = spList.find((sp) => String(sp.name).toLowerCase() === subproductName.toLowerCase());
    if (match?.id != null) subproductIds = [Number(match.id)];
    else if (spList[0]?.id != null) subproductIds = [Number(spList[0].id)];
  }

  return { productIds, subproductIds };
}

export async function resolveProductId(client: ArmorCodeCatalogClient, productName: string): Promise<number | null> {
  const products = await client.listProducts(productName);
  const content = listContent(products);
  const match = content.find((p) => String(p.name).toLowerCase() === productName.toLowerCase());
  if (match?.id != null) return Number(match.id);
  if (content[0]?.id != null) return Number(content[0].id);
  return null;
}

export async function resolveSubproductId(
  client: ArmorCodeCatalogClient,
  subproductName: string,
  productName = "",
): Promise<number | null> {
  const { productIds } = productName ? await resolveProductSubproduct(client, productName) : {};
  const subproducts = await client.listSubproducts({ productIds, search: subproductName });
  const spList = listContent(subproducts);
  const match = spList.find((sp) => String(sp.name).toLowerCase() === subproductName.toLowerCase());
  if (match?.id != null) return Number(match.id);
  if (spList[0]?.id != null) return Number(spList[0].id);
  return null;
}
