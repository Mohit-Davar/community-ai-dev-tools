import crypto from "node:crypto";

import type { NextFunction, Request, Response } from "express";

import { env } from "@/lib/env";

const hash = (value: string) =>
  crypto.createHash("sha256").update(value).digest();

/** Requires `Authorization: Bearer <SYNC_TOKEN>`. */
export function requireSyncToken(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!env.SYNC_TOKEN) {
    return res.status(503).json({ error: "SYNC_TOKEN is not set" });
  }
  const received = req.header("authorization") ?? "";
  if (
    !crypto.timingSafeEqual(hash(received), hash(`Bearer ${env.SYNC_TOKEN}`))
  ) {
    return res.status(401).json({ error: "Invalid token" });
  }
  next();
}
