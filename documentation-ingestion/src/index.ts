import { app } from "@/app";
import { startScheduler } from "@/indexer/scheduler";
import { env } from "@/lib/env";
import { readSourcesFile, registerSources } from "@/lib/sources";

registerSources(readSourcesFile());

app.listen(env.PORT, (error) => {
  if (error) {
    throw error;
  }
  console.log(`[ingestion] Server running at http://localhost:${env.PORT}`);
  startScheduler();
});
