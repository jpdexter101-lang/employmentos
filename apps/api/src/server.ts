import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { createClaudeProvider, DEFAULT_MODELS, modelForTier, type AiProvider } from "@eos/ai";
import { createAgentActionLogger, createUploadRepo, schema, type DatabaseHandle } from "@eos/db";
import { desc } from "drizzle-orm";
import Fastify from "fastify";
import { registerAuth, sameOriginGuard } from "./auth/routes.ts";
import { createAuthService, devOutboxMailer, type Mailer } from "./auth/service.ts";
import { createResumeReader } from "./extraction/reader.ts";
import { sampleFiles } from "./extraction/samples.ts";
import { registerProfile } from "./profile/routes.ts";
import { createKitMaker } from "./apply/kit.ts";
import { registerApplications } from "./apply/routes.ts";
import { createJobFeeds, FeedError, type FetchJson } from "./jobs/feeds.ts";
import { createJobMatcher } from "./jobs/matcher.ts";
import { registerJobs } from "./jobs/routes.ts";
import { createResumeMaker } from "./resume/maker.ts";
import { registerResumes } from "./resume/routes.ts";
import { registerUploads } from "./uploads/routes.ts";
import type { FileStore } from "./uploads/store.ts";

export interface ServerOptions {
  db: DatabaseHandle;
  /** Public address of the web app, used in sign-in links. */
  baseUrl?: string;
  /** How emails leave the app. Defaults to the development outbox. */
  mailer?: Mailer;
  /** Test Grounds extras (dev inbox). Never on in production. */
  devTools?: boolean;
  /** Mark cookies Secure. Off only for plain-http local development. */
  secureCookies?: boolean;
  now?: () => Date;
  /** Built web app to serve (apps/web/dist). Optional so tests can skip it. */
  webDist?: string;
  /** Where the Test Grounds status file lives (written by scripts/test-grounds-status.mjs). */
  statusFile?: string;
  /** The feature list (test-grounds/features.json). */
  featuresFile?: string;
  /** The AI provider. Defaults to Claude, which stays switched off until ANTHROPIC_API_KEY is set. */
  ai?: AiProvider;
  /** Private storage for uploaded files. Uploads are switched off without it. */
  store?: FileStore;
  /** Answers resume reading when `ai` is not connected (Test Grounds sample answers). */
  aiFallback?: AiProvider;
  /** Answers the resume makeover when `ai` is not connected (Test Grounds sample makeovers). */
  polishFallback?: AiProvider;
  /** How job-board feeds are fetched. Left out, job lists are never fetched (tests pass invented feeds). */
  jobFetch?: FetchJson;
  /** Fetch job lists on start and every six hours. Test Grounds only for now. */
  autoRefreshJobs?: boolean;
  /**
   * Host names this server answers to, such as "127.0.0.1:7815". Any other Host
   * is refused, which stops DNS-rebinding attacks from other websites.
   */
  allowedHosts?: string[];
}

export async function buildServer(opts: ServerOptions) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const ai = opts.ai ?? createClaudeProvider();
  await app.register(fastifyCookie);
  if (opts.allowedHosts) {
    const allowed = new Set(opts.allowedHosts.map((h) => h.toLowerCase()));
    app.addHook("onRequest", async (req, reply) => {
      if (!allowed.has(String(req.headers.host ?? "").toLowerCase())) {
        return reply.code(421).send({ error: "wrong_host", message: "This server does not answer to that address." });
      }
    });
  }
  app.addHook("onRequest", sameOriginGuard);

  const auth = createAuthService({
    db: opts.db,
    mailer: opts.mailer ?? devOutboxMailer(opts.db),
    baseUrl: opts.baseUrl ?? "http://127.0.0.1:7815",
    ...(opts.now ? { now: opts.now } : {}),
  });
  await registerAuth(app, auth, { secureCookies: opts.secureCookies ?? true });
  await registerProfile(app, { db: opts.db });
  const maker = createResumeMaker({
    db: opts.db,
    ai,
    log: createAgentActionLogger(opts.db),
    ...(opts.polishFallback ? { fallback: opts.polishFallback } : {}),
  });
  await registerResumes(app, { db: opts.db, maker });

  const feeds = createJobFeeds({
    db: opts.db,
    fetchJson:
      opts.jobFetch ??
      (async () => {
        throw new FeedError("http", "Job lists are switched off on this server.");
      }),
  });
  const matcher = createJobMatcher({ db: opts.db });
  await registerJobs(app, { db: opts.db, feeds, matcher });
  const kits = createKitMaker({ db: opts.db, ai, maker, log: createAgentActionLogger(opts.db) });
  await registerApplications(app, { db: opts.db, kits });
  app.addHook("onReady", async () => {
    await kits.recover();
  });
  let jobTimer: NodeJS.Timeout | null = null;
  app.addHook("onReady", async () => {
    await feeds.seedStarter();
    if (opts.autoRefreshJobs) {
      void feeds.refreshStale();
      jobTimer = setInterval(() => void feeds.refreshStale(), 6 * 60 * 60 * 1000);
      jobTimer.unref();
    }
  });
  app.addHook("onClose", async () => {
    if (jobTimer) clearInterval(jobTimer);
  });
  app.addHook("onReady", async () => {
    await maker.recover();
  });
  if (opts.store) {
    const store = opts.store;
    const reader = createResumeReader({
      db: opts.db,
      store,
      ai,
      log: createAgentActionLogger(opts.db),
      ...(opts.aiFallback ? { fallback: opts.aiFallback } : {}),
    });
    await registerUploads(app, {
      db: opts.db,
      store,
      now: opts.now ?? (() => new Date()),
      hooks: { onStored: (userId, upload) => void reader.read(userId, upload.id) },
    });
    // Read a file again (after a failure, or once AI is switched on).
    app.post<{ Params: { id: string } }>("/api/uploads/:id/read", async (req, reply) => {
      if (!req.user) return reply.code(401).send({ error: "signed_out", message: "You are signed out." });
      const upload = /^[0-9a-f-]{36}$/i.test(req.params.id)
        ? await createUploadRepo(opts.db, req.user.id).get(req.params.id)
        : null;
      if (!upload) return reply.code(404).send({ error: "not_found", message: "That file was not found." });
      if (upload.extractionStatus === "reading" || upload.extractionStatus === "pending") return { ok: true }; // already queued
      await createUploadRepo(opts.db, req.user.id).setStatus(upload.id, "pending");
      void reader.read(req.user.id, upload.id);
      return { ok: true };
    });
    app.addHook("onReady", async () => {
      await reader.recover();
    });
  }

  // Plain-language answers for the errors people can actually cause.
  app.setErrorHandler((err: { statusCode?: number }, _req, reply) => {
    if (err.statusCode === 413) {
      return reply.code(413).send({ error: "too_large", message: "This file is over 10 MB. Try saving it again as PDF." });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: "bad_request", message: "That request could not be read." });
    }
    reply.log.error(err);
    return reply.code(500).send({ error: "server_error", message: "Something went wrong on our side. Try again." });
  });

  if (opts.devTools) {
    // Invented sample resumes to try uploading.
    app.get("/api/dev/samples", async () => ({
      samples: sampleFiles().map((f) => ({ id: f.id, situation: f.situation, fileName: f.fileName })),
    }));
    app.get<{ Params: { id: string } }>("/api/dev/samples/:id", async (req, reply) => {
      const f = sampleFiles().find((x) => x.id === req.params.id);
      if (!f) return reply.code(404).send({ error: "not_found" });
      return reply
        .header("content-type", f.mediaType)
        .header("content-disposition", `attachment; filename="${f.fileName}"`)
        .send(f.data);
    });

    // The emails the app "sent", so sign-in can be tried without a real mail service.
    app.get("/api/dev/outbox", async () => {
      const rows = await opts.db.system
        .select()
        .from(schema.devOutbox)
        .orderBy(desc(schema.devOutbox.createdAt))
        .limit(20);
      return { emails: rows };
    });
  }

  app.get("/api/health", async () => {
    const r = await opts.db.pg.query<{ ok: number }>("SELECT 1 AS ok");
    return { ok: r.rows[0]?.ok === 1, service: "employmentos-api" };
  });

  // Test Grounds: the automated test results plus checks run live against this server.
  app.get("/api/test-grounds", async () => {
    const [features, status] = await Promise.all([
      readJson(opts.featuresFile),
      readJson(opts.statusFile),
    ]);
    return { features, status, live: await liveChecks(opts.db, ai), devTools: opts.devTools === true };
  });

  if (opts.webDist && existsSync(opts.webDist)) {
    // wildcard: files are looked up per request, so a rebuild of the web app needs no restart.
    await app.register(fastifyStatic, { root: opts.webDist, wildcard: true });
    // Single-page app: unknown non-API paths get index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/assets/")) {
        return reply.code(404).send({ error: "not found" });
      }
      return reply.sendFile("index.html");
    });
  }

  return app;
}

async function readJson(file?: string): Promise<unknown> {
  if (!file || !existsSync(file)) return null;
  return JSON.parse(await readFile(file, "utf8"));
}

interface LiveCheck {
  name: string;
  ok: boolean;
  detail: string;
  /** Not broken, just waiting on a decision or an API key. */
  waiting?: boolean;
}

/** Real checks against the running server's own database, so the page never just repeats old test results. */
async function liveChecks(db: DatabaseHandle, ai: AiProvider): Promise<LiveCheck[]> {
  const checks: LiveCheck[] = [];
  const run = async (name: string, fn: () => Promise<string>) => {
    try {
      checks.push({ name, ok: true, detail: await fn() });
    } catch (err) {
      checks.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  };

  await run("Database answers", async () => {
    const r = await db.pg.query<{ v: string }>("SELECT current_setting('server_version') AS v");
    return `PostgreSQL ${r.rows[0]?.v ?? "?"} (embedded, development only)`;
  });
  await run("Migrations applied", async () => {
    const r = await db.pg.query<{ name: string }>("SELECT name FROM _migrations ORDER BY name");
    if (r.rows.length === 0) throw new Error("none applied");
    return r.rows.map((x) => x.name).join(", ");
  });
  await run("Row-level security switched on", async () => {
    const r = await db.pg.query<{ relname: string; on: boolean; forced: boolean }>(
      `SELECT relname, relrowsecurity AS on, relforcerowsecurity AS forced
         FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> '_migrations'`,
    );
    const off = r.rows.filter((x) => !x.on || !x.forced).map((x) => x.relname);
    if (off.length) throw new Error(`not protected: ${off.join(", ")}`);
    return `${r.rows.length} tables protected`;
  });
  const models = (Object.keys(DEFAULT_MODELS) as (keyof typeof DEFAULT_MODELS)[])
    .map((t) => `${t}: ${modelForTier(t)}`)
    .join(", ");
  checks.push(
    ai.configured
      ? { name: "AI connection", ok: true, detail: `${ai.name} is connected. Models (${models}).` }
      : {
          name: "AI connection",
          ok: true,
          waiting: true,
          detail: `Not connected yet: no API key on this PC. AI steps use recorded sample answers here. Planned models (${models}).`,
        },
  );
  return checks;
}
