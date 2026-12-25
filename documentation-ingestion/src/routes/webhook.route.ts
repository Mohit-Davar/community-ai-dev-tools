import express from "express";

import {
  handleConfluenceWebhook,
  handleGitHubWebhook,
} from "@/controllers/webhook.controller";
import { verifyGitHubSignature } from "@/middleware/github-signature";
import { requireSyncToken } from "@/middleware/sync-token";

export const webhookRouter = express.Router();

webhookRouter.post(
  "/github",
  // The signature covers the exact bytes GitHub sent
  express.raw({ limit: "10mb", type: "application/json" }),
  verifyGitHubSignature,
  handleGitHubWebhook
);
webhookRouter.post(
  "/confluence/:sourceId",
  requireSyncToken,
  handleConfluenceWebhook
);
