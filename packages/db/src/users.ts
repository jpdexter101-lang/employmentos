import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "./client.ts";
import { careerProfiles, users } from "./schema.ts";

export function normaliseEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That does not look like an email address.");
  return email;
}

/**
 * Find or create a person by email, with an empty career profile.
 * System-level on purpose: this runs before anyone is signed in.
 */
export async function findOrCreateUser(handle: DatabaseHandle, rawEmail: string) {
  const email = normaliseEmail(rawEmail);
  return handle.system.transaction(async (tx) => {
    const existing = await tx.select().from(users).where(eq(users.email, email));
    if (existing[0]) return { user: existing[0], created: false };
    const [user] = await tx.insert(users).values({ email }).returning();
    if (!user) throw new Error("findOrCreateUser: insert returned nothing");
    await tx.insert(careerProfiles).values({ userId: user.id });
    return { user, created: true };
  });
}
