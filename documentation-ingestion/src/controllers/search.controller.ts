import type { Request, Response } from "express";
import { z } from "zod";

import { FiltersSchema } from "@/controllers/filters.schema";
import { searchQuery } from "@/models/search.model";

const SearchSchema = FiltersSchema.extend({
  limit: z.coerce.number().int().positive().max(100).default(20),
  q: z.string().trim().min(1, "Query parameter is required").max(200),
});

export function search(req: Request, res: Response) {
  const result = SearchSchema.safeParse(req.query);
  if (!result.success) {
    return res.status(400).json({
      details: result.error.flatten(),
      error: "Invalid query parameters",
    });
  }
  return res.json({ results: searchQuery(result.data) });
}
