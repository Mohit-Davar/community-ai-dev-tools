import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { Database } from "bun:sqlite";

import { env } from "@/lib/env";

mkdirSync(dirname(resolve(env.DATABASE_PATH)), {
  recursive: true,
});

export const db = new Database(env.DATABASE_PATH);

db.run("PRAGMA foreign_keys = ON;");
db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA synchronous = NORMAL;");
db.run(readFileSync(join(import.meta.dirname, "../../schema.sql"), "utf8"));
