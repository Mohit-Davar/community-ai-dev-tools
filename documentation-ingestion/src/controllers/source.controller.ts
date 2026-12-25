import type { Request, Response } from "express";

import { syncSource } from "@/indexer/service";
import { getSourceByIdQuery, getSourcesQuery } from "@/models/source.model";

export function getSources(_: Request, res: Response) {
  return res.json({ sources: getSourcesQuery() });
}

export function startSourceSync(req: Request, res: Response) {
  const source = getSourceByIdQuery(String(req.params.id));
  if (!source) {
    return res.status(404).json({ error: "Source not found" });
  }
  // Progress is reported by GET /api/sources
  void syncSource(source.id, "manual");
  return res.status(202).json({ status: "sync_started" });
}
