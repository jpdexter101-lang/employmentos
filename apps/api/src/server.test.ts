import { openDatabase, type DatabaseHandle } from "@eos/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "./server.ts";

let db: DatabaseHandle;
beforeAll(async () => {
  db = await openDatabase();
});
afterAll(async () => {
  await db?.close();
});

describe("[T01] skeleton: API server", () => {
  it("health check reaches the database", async () => {
    const app = await buildServer({ db });
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, service: "employmentos-api" });
    await app.close();
  });

  it("Test Grounds endpoint runs live checks and they pass", async () => {
    const app = await buildServer({ db });
    const res = await app.inject({ method: "GET", url: "/api/test-grounds" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { live: { name: string; ok: boolean; detail: string }[] };
    expect(body.live.length).toBeGreaterThanOrEqual(3);
    for (const check of body.live) expect(check.ok, `${check.name}: ${check.detail}`).toBe(true);
    await app.close();
  });

  it("unknown API routes return 404, not the web page", async () => {
    const app = await buildServer({ db });
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe("[T03] sign-in safety: other websites cannot reach this server by renaming themselves", () => {
  it("refuses requests addressed to any host name it does not own (DNS rebinding)", async () => {
    const app = await buildServer({ db, devTools: true, allowedHosts: ["127.0.0.1:7815", "localhost:7815"] });
    const as = (host: string) => app.inject({ method: "GET", url: "/api/dev/outbox", headers: { host } });
    expect((await as("evil.test:7815")).statusCode).toBe(421);
    expect((await as("127.0.0.1:7815")).statusCode).toBe(200);
    expect((await as("LOCALHOST:7815")).statusCode).toBe(200);
    await app.close();
  });
});
