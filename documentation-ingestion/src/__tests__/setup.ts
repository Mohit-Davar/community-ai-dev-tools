// Set before any test imports env.ts, so tests never touch real data or secrets
Object.assign(process.env, {
  CONFLUENCE_API_TOKEN: "",
  CONFLUENCE_BASE_URL: "https://wiki.test",
  CONFLUENCE_EMAIL: "",
  DATABASE_PATH: ":memory:",
  GITHUB_TOKEN: "",
  GITHUB_WEBHOOK_SECRET: "secret",
  SYNC_TOKEN: "token",
});
