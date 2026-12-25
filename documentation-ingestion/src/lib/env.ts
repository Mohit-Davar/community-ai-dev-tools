import { z } from "zod";

export const env = z
  .object({
    // Only needed for spaces that are not public
    CONFLUENCE_API_TOKEN: z.string().optional(),
    CONFLUENCE_BASE_URL: z
      .string()
      .url()
      .default("https://mifosforge.jira.com"),
    CONFLUENCE_EMAIL: z.string().optional(),
    // Database
    DATABASE_PATH: z.string().default("./data/docs.db"),
    // GitHub
    GITHUB_TOKEN: z.string().optional(),
    GITHUB_WEBHOOK_SECRET: z.string().optional(),
    // Server
    PORT: z.coerce.number().default(3001),
    // Sources
    SOURCES_PATH: z.string().default("./sources.json"),
    SYNC_INTERVAL_HOURS: z.coerce.number().min(0).default(6),
    SYNC_TOKEN: z.string().optional(),
  })
  .parse(
    // An empty value in .env means "not set"
    Object.fromEntries(
      Object.entries(process.env).filter(([, value]) => value !== "")
    )
  );
