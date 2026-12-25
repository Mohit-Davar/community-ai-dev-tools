import express from "express";

import { getSources, startSourceSync } from "@/controllers/source.controller";
import { requireSyncToken } from "@/middleware/sync-token";

export const sourceRouter = express.Router();

sourceRouter.get("/", getSources);
sourceRouter.post("/:id/sync", requireSyncToken, startSourceSync);
