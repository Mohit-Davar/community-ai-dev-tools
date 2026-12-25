import express from "express";

import { apiRouter } from "@/routes";
import { webhookRouter } from "@/routes/webhook.route";

export const app = express();

app.disable("x-powered-by");
app.get("/health", (_, res) => {
  res.json({ status: "ok" });
});
app.use("/webhooks", webhookRouter);
app.use("/api", apiRouter);
app.use((_, res) => {
  res.status(404).json({ error: "Not found" });
});
