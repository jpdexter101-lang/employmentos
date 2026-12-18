// Starts the local Test Grounds server on a development machine.
// Development only: embedded database, 127.0.0.1, no sign-in yet.
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openDatabase } from "@eos/db";
import { createSampleProvider } from "./extraction/samples.ts";
import { httpFetchJson } from "./jobs/feeds.ts";
import { createSamplePolishProvider } from "./resume/samples.ts";
import { buildServer } from "./server.ts";
import { createDiskStore } from "./uploads/store.ts";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

// Avoid reserved development ports.
const RESERVED = new Set([7400, 7600, 7811]);
const port = Number(process.env.EOS_PORT ?? 7815);
if (!Number.isInteger(port) || RESERVED.has(port)) {
  throw new Error(`EOS_PORT ${process.env.EOS_PORT} is not allowed (7400, 7600 and 7811 are reserved).`);
}

const dataDir = root(".data/pglite");
mkdirSync(dataDir, { recursive: true });
const db = await openDatabase({ dataDir });

const app = await buildServer({
  db,
  baseUrl: `http://127.0.0.1:${port}`,
  allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
  devTools: true, // local Test Grounds only
  secureCookies: false, // plain http on 127.0.0.1

  store: createDiskStore(root(".data/uploads")),
  aiFallback: await createSampleProvider(), // Test Grounds: sample answers until a key is set
  polishFallback: createSamplePolishProvider(), // Test Grounds: sample makeovers until a key is set
  jobFetch: httpFetchJson(), // public Greenhouse, Lever and Ashby job lists
  autoRefreshJobs: true,
  webDist: root("apps/web/dist"),
  statusFile: root(".test-grounds/status.json"),
  featuresFile: root("test-grounds/features.json"),
});

await app.listen({ host: "127.0.0.1", port });
console.log(`EmploymentOS Test Grounds: http://127.0.0.1:${port}`);

const shutdown = async () => {
  await app.close();
  await db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
