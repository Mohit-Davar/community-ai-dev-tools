import type { Request, Response } from "express";

import { FiltersSchema } from "@/controllers/filters.schema";
import { getPageByIdQuery, getPagesQuery } from "@/models/page.model";

export function getPages(req: Request, res: Response) {
  const result = FiltersSchema.safeParse(req.query);
  if (!result.success) {
    return res.status(400).json({
      details: result.error.flatten(),
      error: "Invalid query parameters",
    });
  }
  return res.json({ pages: getPagesQuery(result.data) });
}

export function getPage(req: Request, res: Response) {
  const page = getPageByIdQuery(String(req.params.id));
  if (!page) {
    return res.status(404).json({ error: "Page not found" });
  }
  return res.json(page);
}
