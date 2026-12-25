import type { Request, Response } from "express";

import { getProductsQuery } from "@/models/product.model";

export function getProducts(_: Request, res: Response) {
  return res.json({ products: getProductsQuery() });
}
