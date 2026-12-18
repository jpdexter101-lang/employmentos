import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema.ts";

export type Db = PgliteDatabase<typeof schema>;
/** A transaction scoped to one person. Row-level security is active inside it. */
export type UserTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface DatabaseHandle {
  /** System access (bypasses row-level security). Only for sign-up, migrations and jobs. */
  system: Db;
  pg: PGlite;
  close(): Promise<void>;
}

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Open the development/test database. `dataDir` keeps data on disk between runs;
 * leave it out for a throwaway in-memory database (tests).
 * Production will use a real PostgreSQL server behind the same interface.
 */
export async function openDatabase(options: { dataDir?: string } = {}): Promise<DatabaseHandle> {
  const pg = options.dataDir ? new PGlite(options.dataDir) : new PGlite();
  await pg.waitReady;
  await migrate(pg);
  const system = drizzle(pg, { schema });
  return { system, pg, close: () => pg.close() };
}

/** Apply every migrations/*.sql file not yet applied, in file-name order, each in its own transaction. */
export async function migrate(pg: PGlite): Promise<string[]> {
  await pg.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const applied = new Set(
    (await pg.query<{ name: string }>("SELECT name FROM _migrations")).rows.map((r) => r.name),
  );
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const body = await readFile(join(MIGRATIONS_DIR, file), "utf8");
    await pg.transaction(async (tx) => {
      await tx.exec(body);
      await tx.query("INSERT INTO _migrations (name) VALUES ($1)", [file]);
    });
    ran.push(file);
  }
  return ran;
}

/**
 * Run `fn` as one person. Inside, the connection switches to the restricted
 * app_user role and row-level security only shows that person's rows.
 * Everything person-owned must go through here.
 */
export async function withUser<T>(
  handle: DatabaseHandle,
  userId: string,
  fn: (tx: UserTx) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(userId)) throw new Error("withUser: userId must be a UUID");
  return handle.system.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE app_user`);
    await tx.execute(sql`SELECT set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}
