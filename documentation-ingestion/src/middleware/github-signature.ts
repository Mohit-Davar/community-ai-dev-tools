import crypto from "node:crypto";

import type { NextFunction, Request, Response } from "express";

import { env } from "@/lib/env";

/** Rejects webhook calls that were not signed with our secret. */
export function verifyGitHubSignature(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!env.GITHUB_WEBHOOK_SECRET) {
    return res.status(503).json({ error: "GITHUB_WEBHOOK_SECRET is not set" });
  }
  const digest = crypto
    .createHmac("sha256", env.GITHUB_WEBHOOK_SECRET)
    .update(Buffer.isBuffer(req.body) ? req.body : "")
    .digest("hex");
  const expected = Buffer.from(`sha256=${digest}`);
  const received = Buffer.from(req.header("x-hub-signature-256") ?? "");
  // timingSafeEqual throws when the lengths differ
  if (
    received.length !== expected.length ||
    !crypto.timingSafeEqual(received, expected)
  ) {
    return res.status(401).json({ error: "Invalid signature" });
  }
  next();
}
