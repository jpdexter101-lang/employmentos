import { openDatabase, schema, withUser, type DatabaseHandle } from "@eos/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../server.ts";
import { SESSION_COOKIE } from "./routes.ts";

let db: DatabaseHandle;
let clock = new Date("2026-12-09T12:00:00Z");
let app: Awaited<ReturnType<typeof buildServer>>;
const ORIGIN = "http://127.0.0.1:7815";

beforeAll(async () => {
  db = await openDatabase();
  app = await buildServer({ db, devTools: true, secureCookies: true, baseUrl: ORIGIN, now: () => clock });
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

const json = (url: string, body: unknown, cookie?: string) =>
  app.inject({
    method: "POST",
    url,
    headers: { "content-type": "application/json", host: "127.0.0.1:7815", origin: ORIGIN },
    payload: JSON.stringify(body),
    ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}),
  });
const get = (url: string, cookie?: string) =>
  app.inject({ method: "GET", url, ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}) });

/** Email of the person a cookie signs in as, or null when it signs in nobody. */
async function whoIs(cookie: string): Promise<string | null> {
  const res = await get("/api/me", cookie);
  expect(res.statusCode).toBe(200);
  return (res.json() as { user: { email: string } | null }).user?.email ?? null;
}

/** Latest link sent to an address, from the dev outbox. */
async function latestToken(email: string): Promise<string> {
  const res = await get("/api/dev/outbox");
  const mail = (res.json() as { emails: { toAddress: string; link: string }[] }).emails.find(
    (e) => e.toAddress === email,
  );
  if (!mail) throw new Error(`no email to ${email}`);
  return new URL(mail.link).hash.replace("#token=", "");
}

async function signIn(email: string): Promise<string> {
  expect((await json("/api/auth/email-link", { email })).statusCode).toBe(200);
  const res = await json("/api/auth/verify", { token: await latestToken(email) });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!cookie) throw new Error("no session cookie");
  return cookie.value;
}

describe("[T03] sign in with an email link", () => {
  it("sends a link, and the link signs you in with a locked-down cookie", async () => {
    const res = await json("/api/auth/email-link", { email: "Pat@Example.test" });
    expect(res.statusCode).toBe(200);
    const token = await latestToken("pat@example.test");
    expect(token.length).toBeGreaterThanOrEqual(40);

    const verify = await json("/api/auth/verify", { token });
    expect(verify.statusCode).toBe(200);
    const cookie = verify.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.secure).toBe(true);
    expect(cookie.sameSite).toBe("Lax");

    const me = await get("/api/me", cookie.value);
    expect(me.statusCode).toBe(200);
    expect((me.json() as { user: { email: string } }).user.email).toBe("pat@example.test");
  });

  it("a link works only once", async () => {
    await json("/api/auth/email-link", { email: "once@example.test" });
    const token = await latestToken("once@example.test");
    expect((await json("/api/auth/verify", { token })).statusCode).toBe(200);
    const again = await json("/api/auth/verify", { token });
    expect(again.statusCode).toBe(400);
    expect((again.json() as { error: string }).error).toBe("link_invalid");
  });

  it("a link expires after 15 minutes", async () => {
    await json("/api/auth/email-link", { email: "late@example.test" });
    const token = await latestToken("late@example.test");
    clock = new Date(clock.getTime() + 16 * 60 * 1000);
    expect((await json("/api/auth/verify", { token })).statusCode).toBe(400);
  });

  it("a made-up or altered link does nothing", async () => {
    await json("/api/auth/email-link", { email: "alter@example.test" });
    const token = await latestToken("alter@example.test");
    const altered = (token[0] === "A" ? "B" : "A") + token.slice(1);
    expect((await json("/api/auth/verify", { token: altered })).statusCode).toBe(400);
    expect((await json("/api/auth/verify", { token: "x".repeat(500) })).statusCode).toBe(400);
  });

  it("stores only hashes, never the link or session secret itself", async () => {
    await json("/api/auth/email-link", { email: "hash@example.test" });
    const token = await latestToken("hash@example.test");
    const session = (await json("/api/auth/verify", { token })).cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    const dump = JSON.stringify([
      (await db.pg.query("SELECT * FROM auth_email_tokens")).rows,
      (await db.pg.query("SELECT * FROM auth_sessions")).rows,
    ]);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(session);
  });

  it("does not reveal whether an account exists, and creates no account until the link is used", async () => {
    const res = await json("/api/auth/email-link", { email: "nobody-yet@example.test" });
    expect(res.json()).toEqual({ ok: true });
    const { rows } = await db.pg.query("SELECT 1 FROM users WHERE email = 'nobody-yet@example.test'");
    expect(rows).toHaveLength(0);
  });

  it("limits how many links one address can request", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await json("/api/auth/email-link", { email: "spam@example.test" })).statusCode).toBe(200);
    }
    const sixth = await json("/api/auth/email-link", { email: "spam@example.test" });
    expect(sixth.statusCode).toBe(429);
  });

  it("explains a bad email address in plain words", async () => {
    const res = await json("/api/auth/email-link", { email: "not an email" });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string }).message).toMatch(/does not look like an email/);
  });

  it("signing out ends the session", async () => {
    const cookie = await signIn("leaver@example.test");
    expect((await json("/api/auth/logout", {}, cookie)).statusCode).toBe(200);
    expect(await whoIs(cookie)).toBeNull();
  });

  it("sessions expire after 30 days", async () => {
    const cookie = await signIn("old@example.test");
    clock = new Date(clock.getTime() + 31 * 24 * 60 * 60 * 1000);
    expect(await whoIs(cookie)).toBeNull();
  });

  it("you can see your devices and sign one out, but never someone else's", async () => {
    const phone = await signIn("two@example.test");
    const laptop = await signIn("two@example.test");
    const other = await signIn("someone-else@example.test");

    const list = (await get("/api/auth/sessions", laptop)).json() as { sessions: { id: string; current: boolean }[] };
    expect(list.sessions).toHaveLength(2);
    const phoneSession = list.sessions.find((s) => !s.current)!;

    const otherList = (await get("/api/auth/sessions", other)).json() as { sessions: { id: string }[] };
    const theirSession = otherList.sessions[0]!.id;
    const del = (id: string, cookie: string) =>
      app.inject({
        method: "DELETE",
        url: `/api/auth/sessions/${id}`,
        headers: { host: "127.0.0.1:7815", origin: ORIGIN },
        cookies: { [SESSION_COOKIE]: cookie },
      });

    expect((await del(theirSession, laptop)).statusCode).toBe(404);
    expect(await whoIs(other)).toBe("someone-else@example.test");

    expect((await del(phoneSession.id, laptop)).statusCode).toBe(200);
    expect(await whoIs(phone)).toBeNull();
    expect(await whoIs(laptop)).toBe("two@example.test");
  });

  it("blocks requests from other websites and non-JSON form posts", async () => {
    const crossSite = await app.inject({
      method: "POST",
      url: "/api/auth/email-link",
      headers: { "content-type": "application/json", host: "127.0.0.1:7815", origin: "https://evil.example" },
      payload: JSON.stringify({ email: "x@example.test" }),
    });
    expect(crossSite.statusCode).toBe(403);
    const formPost = await app.inject({
      method: "POST",
      url: "/api/auth/email-link",
      headers: { "content-type": "application/x-www-form-urlencoded", host: "127.0.0.1:7815" },
      payload: "email=x%40example.test",
    });
    expect(formPost.statusCode).toBe(415);
  });

  it("the app's restricted database role cannot touch sign-in tables at all", async () => {
    const someone = (await db.pg.query<{ id: string }>("SELECT id FROM users LIMIT 1")).rows[0]!.id;
    for (const table of Object.keys(schema.SYSTEM_TABLES)) {
      await expect(
        withUser(db, someone, (tx) => tx.execute(sql.raw(`SELECT count(*) FROM ${table}`))),
        table,
      ).rejects.toThrow();
    }
  });
});
