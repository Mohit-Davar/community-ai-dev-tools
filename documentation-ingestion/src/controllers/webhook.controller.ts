import type { Request, Response } from "express";
import { z } from "zod";

import { syncPushedSources, syncSource } from "@/indexer/service";
import { getSourceByIdQuery } from "@/models/source.model";

const PushSchema = z.object({
  ref: z.string(),
  repository: z.object({
    default_branch: z.string(),
    name: z.string(),
    owner: z.object({ login: z.string() }),
  }),
});

export function handleGitHubWebhook(req: Request, res: Response) {
  if (req.header("x-github-event") !== "push") {
    return res.json({ status: "ignored" });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(req.body.toString());
  } catch {
    return res.status(400).json({ error: "Body is not valid JSON" });
  }
  const result = PushSchema.safeParse(payload);
  if (!result.success) {
    return res.status(400).json({ error: "Unexpected push payload" });
  }

  const { ref, repository } = result.data;
  syncPushedSources(
    repository.owner.login,
    repository.name,
    ref.replace(/^refs\/heads\//, ""),
    repository.default_branch
  );
  return res.status(202).json({ status: "accepted" });
}

/**
 * Called when something changes in a Confluence source. A space is read in a
 * few requests, so the whole source is synced whatever the change was.
 */
export function handleConfluenceWebhook(req: Request, res: Response) {
  const source = getSourceByIdQuery(String(req.params.sourceId));
  if (source?.provider_id !== "confluence") {
    return res.status(404).json({ error: "Confluence source not found" });
  }
  void syncSource(source.id, "webhook");
  return res.status(202).json({ status: "accepted" });
}
