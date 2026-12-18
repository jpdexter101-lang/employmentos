// Sign-in by one-time email link, and server-side sessions.
// Secrets (link tokens, session tokens) are random 32-byte values; only their
// SHA-256 hashes are stored, so a database leak cannot be replayed as a login.
import { createHash, randomBytes } from "node:crypto";
import { findOrCreateUser, normaliseEmail, schema, type DatabaseHandle } from "@eos/db";
import { and, count, desc, eq, gt, gte, isNull } from "drizzle-orm";

const { authEmailTokens, authSessions, devOutbox, users } = schema;

export const LINK_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const LINK_LIMIT = 5; // per email address, per LINK_TTL window
const TOUCH_EVERY_MS = 5 * 60 * 1000;

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  link?: string;
}
export interface Mailer {
  send(msg: OutgoingEmail): Promise<void>;
}

/** Development mailer: "sends" by saving to dev_outbox, shown on the Test Grounds page. */
export function devOutboxMailer(db: DatabaseHandle): Mailer {
  return {
    async send(msg) {
      await db.system
        .insert(devOutbox)
        .values({ toAddress: msg.to, subject: msg.subject, bodyText: msg.text, link: msg.link ?? null });
    },
  };
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");

export interface AuthOptions {
  db: DatabaseHandle;
  mailer: Mailer;
  /** Public address of the web app, used to build the link, e.g. http://127.0.0.1:7815 */
  baseUrl: string;
  now?: () => Date;
}

export type RequestLinkResult = { status: "sent" } | { status: "rate_limited" };

export function createAuthService(opts: AuthOptions) {
  const now = opts.now ?? (() => new Date());
  const { system } = opts.db;

  return {
    /**
     * Email a sign-in link. Always answers "sent" for a valid address, whether or
     * not an account exists, so the form cannot be used to discover who has one.
     */
    async requestLink(rawEmail: string): Promise<RequestLinkResult> {
      const email = normaliseEmail(rawEmail);
      const t = now();
      const windowStart = new Date(t.getTime() - LINK_TTL_MS);
      const [recent] = await system
        .select({ n: count() })
        .from(authEmailTokens)
        .where(and(eq(authEmailTokens.email, email), gte(authEmailTokens.createdAt, windowStart)));
      if ((recent?.n ?? 0) >= LINK_LIMIT) return { status: "rate_limited" };

      const token = newSecret();
      await system.insert(authEmailTokens).values({
        email,
        tokenHash: sha256(token),
        createdAt: t,
        expiresAt: new Date(t.getTime() + LINK_TTL_MS),
      });
      const link = `${opts.baseUrl}/signin/confirm#token=${token}`;
      await opts.mailer.send({
        to: email,
        subject: "Your EmploymentOS sign-in link",
        text: [
          "Here is your sign-in link for EmploymentOS.",
          "",
          link,
          "",
          "It works once and expires in 15 minutes.",
          "If you did not ask for this, you can ignore this email. Nobody can sign in without the link.",
        ].join("\n"),
        link,
      });
      return { status: "sent" };
    },

    /** Use a link token once. Returns a new session, or null if the link is unknown, used or expired. */
    async consumeLink(token: string, userAgent: string | null) {
      if (!token || token.length > 200) return null;
      const t = now();
      // Atomic single use: only one caller can flip used_at from NULL.
      const [row] = await system
        .update(authEmailTokens)
        .set({ usedAt: t })
        .where(
          and(
            eq(authEmailTokens.tokenHash, sha256(token)),
            isNull(authEmailTokens.usedAt),
            gt(authEmailTokens.expiresAt, t),
          ),
        )
        .returning({ email: authEmailTokens.email });
      if (!row) return null;

      const { user } = await findOrCreateUser(opts.db, row.email);
      const sessionToken = newSecret();
      const [session] = await system
        .insert(authSessions)
        .values({
          userId: user.id,
          tokenHash: sha256(sessionToken),
          userAgent: userAgent?.slice(0, 300) ?? null,
          createdAt: t,
          lastSeenAt: t,
          expiresAt: new Date(t.getTime() + SESSION_TTL_MS),
        })
        .returning({ id: authSessions.id });
      return { sessionToken, sessionId: session!.id, userId: user.id };
    },

    /** Look up the person behind a session cookie. Null when missing, revoked or expired. */
    async sessionFromToken(token: string | undefined) {
      if (!token || token.length > 200) return null;
      const t = now();
      const [row] = await system
        .select({
          sessionId: authSessions.id,
          lastSeenAt: authSessions.lastSeenAt,
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
        })
        .from(authSessions)
        .innerJoin(users, eq(users.id, authSessions.userId))
        .where(
          and(
            eq(authSessions.tokenHash, sha256(token)),
            isNull(authSessions.revokedAt),
            gt(authSessions.expiresAt, t),
            isNull(users.deletedAt),
          ),
        );
      if (!row) return null;
      if (t.getTime() - row.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
        await system.update(authSessions).set({ lastSeenAt: t }).where(eq(authSessions.id, row.sessionId));
      }
      return {
        sessionId: row.sessionId,
        user: { id: row.userId, email: row.email, displayName: row.displayName },
      };
    },

    async listSessions(userId: string) {
      return system
        .select({
          id: authSessions.id,
          userAgent: authSessions.userAgent,
          createdAt: authSessions.createdAt,
          lastSeenAt: authSessions.lastSeenAt,
        })
        .from(authSessions)
        .where(
          and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, now())),
        )
        .orderBy(desc(authSessions.lastSeenAt));
    },

    /** End one session. Only works on the person's own sessions. */
    async revokeSession(userId: string, sessionId: string): Promise<boolean> {
      const rows = await system
        .update(authSessions)
        .set({ revokedAt: now() })
        .where(
          and(eq(authSessions.id, sessionId), eq(authSessions.userId, userId), isNull(authSessions.revokedAt)),
        )
        .returning({ id: authSessions.id });
      return rows.length > 0;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
