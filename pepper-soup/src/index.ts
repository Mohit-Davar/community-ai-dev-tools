import path from "path";
import fs from "fs/promises";

import { runPipeline } from "@/pipeline";
import type { PipelineSourcesInput } from "@/types/index";

// usage: bun start [config/sources.json] [--only route,route]
const args = process.argv.slice(2);
const onlyAt = args.indexOf("--only");
const only =
  onlyAt >= 0
    ? args[onlyAt + 1]
        ?.split(",")
        .map((r) => r.trim())
        .filter(Boolean)
    : undefined;
const sourcesFile = path.resolve(
  args.find((arg, i) => !arg.startsWith("--") && (onlyAt < 0 || i !== onlyAt + 1)) ??
    "./config/sources.json"
);
const config: PipelineSourcesInput = JSON.parse(await fs.readFile(sourcesFile, "utf-8"));
const fromConfig = (value: string) => path.resolve(path.dirname(sourcesFile), value);

if (!/^[A-Za-z0-9_-]+$/.test(config.feature ?? "")) {
  console.error(
    `"feature" must contain only letters, digits, "-" and "_"; got "${config.feature}".`
  );
  process.exit(1);
}
const missing = (
  ["sidebar", "featureMap", "attachmentsRoot", "sidebarMap", "codebase", "uiMap"] as const
).filter((key) => !config[key]);
if (missing.length) {
  console.error(`sources.json is missing: ${missing.join(", ")}.`);
  process.exit(1);
}

await runPipeline({
  featureId: only ? `${config.feature}-smoke` : config.feature,
  projectName: config.name,
  only,
  sources: {
    sidebar: fromConfig(config.sidebar),
    featureMap: fromConfig(config.featureMap),
    attachmentsRoot: fromConfig(config.attachmentsRoot),
    sidebarMap: fromConfig(config.sidebarMap),
    codebase: fromConfig(config.codebase),
    uiMap: fromConfig(config.uiMap),
    webinar: config.webinar ? fromConfig(config.webinar) : undefined,
    superseded: config.superseded,
    internalNames: config.internalNames,
  },
});
