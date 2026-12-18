import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { SESSION_TTL_MS, type AuthService } from "./service.ts";

export const SESSION_COOKIE = "eos_session";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SignedInUser {
  id: string;
  email: string;
  displayName: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    user: SignedInUser | null;
    sessionId: string | null;
  }
}

/** Plain-language errors with a stable code the web app can rely on. */
function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: code, message });
}

export async function registerAuth(app: FastifyInstance, auth: AuthService, opts: { secureCookies: boolean }) {
  app.decorateRequest("user", null);
  app.decorateRequest("sessionId", null);

  // Who is calling: read the session cookie on every API request.
  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/api/")) return;
    const found = await auth.sessionFromToken(req.cookies[SESSION_COOKIE]);
    req.user = found?.user ?? null;
    req.sessionId = found?.sessionId ?? null;
  });

  const setSessionCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: opts.secureCookies,
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
  const clearSessionCookie = (reply: FastifyReply) =>
    reply.clearCookie(SESSION_COOKIE, { path: "/", httpOnly: true, sameSite: "lax", secure: opts.secureCookies });

  app.post("/api/auth/email-link", async (req, reply) => {
    const email = (req.body as { email?: unknown } | null)?.email;
    if (typeof email !== "string" || !email.trim()) {
      return fail(reply, 400, "email_required", "Type your email address.");
    }
    let result;
    try {
      result = await auth.requestLink(email);
    } catch {
      return fail(reply, 400, "email_invalid", "That does not look like an email address. Check it and try again.");
    }
    if (result.status === "rate_limited") {
      return fail(reply, 429, "too_many_links", "Too many sign-in links for this address. Wait 15 minutes and try again.");
    }
    return { ok: true };
  });

  app.post("/api/auth/verify", async (req, reply) => {
    const token = (req.body as { token?: unknown } | null)?.token;
    if (typeof token !== "string") return fail(reply, 400, "token_required", "This sign-in link is incomplete.");
    const session = await auth.consumeLink(token, req.headers["user-agent"] ?? null);
    if (!session) {
      return fail(
        reply,
        400,
        "link_invalid",
        "This link has already been used or has expired. Ask for a new one; it only takes a moment.",
      );
    }
    setSessionCookie(reply, session.sessionToken);
    return { ok: true };
  });

  // Being signed out is a normal answer here, not an error.
  app.get("/api/me", async (req) => ({ user: req.user }));

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.user && req.sessionId) await auth.revokeSession(req.user.id, req.sessionId);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get("/api/auth/sessions", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const sessions = await auth.listSessions(req.user.id);
    return { sessions: sessions.map((s) => ({ ...s, current: s.id === req.sessionId })) };
  });

  app.delete<{ Params: { id: string } }>("/api/auth/sessions/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (!UUID_RE.test(req.params.id) || !(await auth.revokeSession(req.user.id, req.params.id))) {
      return fail(reply, 404, "not_found", "That session was not found. It may already be signed out.");
    }
    if (req.params.id === req.sessionId) clearSessionCookie(reply);
    return { ok: true };
  });
}

/**
 * Cross-site request protection for anything that changes data: the browser must
 * say the request came from this site. Combined with SameSite=Lax cookies and
 * JSON-only bodies, another website cannot act as a signed-in person.
 */
export function sameOriginGuard(req: FastifyRequest, reply: FastifyReply, done: () => void) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" || !req.url.startsWith("/api/")) {
    return done();
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin) {
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (originHost !== host) {
      void fail(reply, 403, "cross_site", "This request came from another website and was blocked.");
      return;
    }
  }
  const type = req.headers["content-type"] ?? "";
  // File uploads send raw bytes. Only on the upload route, and only with a custom
  // header, which a browser will not send cross-site without permission we never give.
  const isUpload =
    req.method === "POST" &&
    req.url === "/api/uploads" &&
    type.startsWith("application/octet-stream") &&
    req.headers["x-eos-upload"] === "1";
  if (req.method !== "DELETE" && !isUpload && !type.startsWith("application/json")) {
    void fail(reply, 415, "json_only", "Requests must be sent as JSON.");
    return;
  }
  done();
}
