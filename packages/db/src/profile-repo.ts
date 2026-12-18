// Career Profile repository. Every function takes the acting person's id and
// runs inside withUser, so row-level security applies to every query.
import { and, asc, eq } from "drizzle-orm";
import { withUser, type DatabaseHandle } from "./client.ts";
import { educationRecords, employmentRecords, profileFacts, skills } from "./schema.ts";

export type NewEmployment = Omit<
  typeof employmentRecords.$inferInsert,
  "id" | "userId" | "createdAt" | "updatedAt"
>;
export type NewEducation = Omit<
  typeof educationRecords.$inferInsert,
  "id" | "userId" | "createdAt" | "updatedAt"
>;
export type NewSkill = Omit<typeof skills.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;
export type NewFact = Omit<
  typeof profileFacts.$inferInsert,
  "id" | "userId" | "createdAt" | "updatedAt" | "status"
>;
export type Fact = typeof profileFacts.$inferSelect;

export function createProfileRepo(handle: DatabaseHandle) {
  return {
    addEmployment: (userId: string, rec: NewEmployment) =>
      withUser(handle, userId, async (tx) => {
        const [row] = await tx.insert(employmentRecords).values({ ...rec, userId }).returning();
        return row!;
      }),

    listEmployment: (userId: string) =>
      withUser(handle, userId, (tx) =>
        tx.select().from(employmentRecords).orderBy(asc(employmentRecords.sortOrder), asc(employmentRecords.createdAt)),
      ),

    addEducation: (userId: string, rec: NewEducation) =>
      withUser(handle, userId, async (tx) => {
        const [row] = await tx.insert(educationRecords).values({ ...rec, userId }).returning();
        return row!;
      }),

    addSkill: (userId: string, rec: NewSkill) =>
      withUser(handle, userId, async (tx) => {
        const [row] = await tx.insert(skills).values({ ...rec, userId }).returning();
        return row!;
      }),

    /** New facts always start as "suggested" unless the person typed them themselves. */
    addFact: (userId: string, fact: NewFact) =>
      withUser(handle, userId, async (tx) => {
        const status = fact.origin === "user_typed" ? "user_confirmed" : "suggested";
        const [row] = await tx.insert(profileFacts).values({ ...fact, userId, status }).returning();
        return row!;
      }),

    listFacts: (userId: string) =>
      withUser(handle, userId, (tx) => tx.select().from(profileFacts).orderBy(asc(profileFacts.createdAt))),

    /** Only confirmed facts may ever reach a generated document. */
    listConfirmedFacts: (userId: string) =>
      withUser(handle, userId, (tx) =>
        tx
          .select()
          .from(profileFacts)
          .where(eq(profileFacts.status, "user_confirmed"))
          .orderBy(asc(profileFacts.createdAt)),
      ),

    setFactStatus: (userId: string, factId: string, status: "user_confirmed" | "rejected") =>
      withUser(handle, userId, async (tx) => {
        const rows = await tx
          .update(profileFacts)
          .set({ status, updatedAt: new Date() })
          .where(and(eq(profileFacts.id, factId)))
          .returning();
        return rows[0] ?? null; // null = not found (or not yours, which looks the same)
      }),
  };
}

export type ProfileRepo = ReturnType<typeof createProfileRepo>;
