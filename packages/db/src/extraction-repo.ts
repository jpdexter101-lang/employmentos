import { and, eq, sql } from "drizzle-orm";
import { withUser, type DatabaseHandle } from "./client.ts";
import {
  certifications,
  educationRecords,
  employmentRecords,
  profileContact,
  profileFacts,
  projects,
  skills,
  uploads,
  type EDUCATION_STATUSES,
  type EMPLOYMENT_TYPES,
  type EXPERIENCE_KINDS,
} from "./schema.ts";

/** What a checked resume reading looks like. Mirrors @eos/ai's ExtractedResume without depending on it. */
export interface ResumeReading {
  contact: {
    fullName: string | null;
    email: string | null;
    phone: string | null;
    city: string | null;
    region: string | null;
    country: string | null;
    links: string[];
  };
  jobs: {
    employer: string;
    title: string;
    location: string | null;
    employmentType: (typeof EMPLOYMENT_TYPES)[number] | null;
    kind: (typeof EXPERIENCE_KINDS)[number];
    startYear: number | null;
    startMonth: number | null;
    endYear: number | null;
    endMonth: number | null;
    isCurrent: boolean;
    bullets: string[];
  }[];
  education: {
    institution: string;
    credential: string | null;
    fieldOfStudy: string | null;
    status: (typeof EDUCATION_STATUSES)[number];
    completionYear: number | null;
    completionMonth: number | null;
  }[];
  skills: string[];
  certifications: { name: string; issuer: string | null; issueYear: number | null; expiryYear: number | null }[];
  projects: { name: string; description: string | null }[];
}

const SUGGESTED = { reviewStatus: "suggested", origin: "extracted_from_upload" } as const;

export interface SaveResult {
  jobs: number;
  facts: number;
  education: number;
  skills: number;
  certifications: number;
  projects: number;
}

/**
 * Save a checked reading as suggestions, all in one transaction. Reading the
 * same file again replaces its earlier suggestions but never touches anything
 * the person already confirmed, rejected or typed.
 */
export async function saveResumeReading(
  db: DatabaseHandle,
  userId: string,
  uploadId: string,
  r: ResumeReading,
  droppedCount: number,
): Promise<SaveResult> {
  return withUser(db, userId, async (tx) => {
    const fromThis = (t: typeof employmentRecords | typeof educationRecords | typeof skills | typeof projects | typeof certifications) =>
      and(eq(t.sourceUploadId, uploadId), eq(t.reviewStatus, "suggested"));
    await tx.delete(profileFacts).where(and(eq(profileFacts.sourceUploadId, uploadId), eq(profileFacts.status, "suggested")));
    for (const t of [employmentRecords, educationRecords, skills, projects, certifications]) {
      await tx.delete(t).where(fromThis(t));
    }

    let facts = 0;
    for (const [i, j] of r.jobs.entries()) {
      const [row] = await tx
        .insert(employmentRecords)
        .values({
          userId,
          employer: j.employer,
          title: j.title,
          location: j.location,
          employmentType: j.employmentType ?? (j.kind === "volunteer" ? "volunteer" : null),
          experienceKind: j.kind,
          startYear: j.startYear,
          startMonth: j.startMonth,
          endYear: j.endYear,
          endMonth: j.endMonth,
          isCurrent: j.isCurrent,
          sortOrder: i,
          sourceUploadId: uploadId,
          ...SUGGESTED,
        })
        .returning({ id: employmentRecords.id });
      if (j.bullets.length) {
        await tx.insert(profileFacts).values(
          j.bullets.map((text) => ({
            userId,
            ownerType: "employment" as const,
            ownerId: row!.id,
            text,
            status: "suggested" as const,
            origin: "extracted_from_upload" as const,
            sourceUploadId: uploadId,
          })),
        );
        facts += j.bullets.length;
      }
    }

    for (const [i, e] of r.education.entries()) {
      await tx.insert(educationRecords).values({ userId, ...e, sortOrder: i, sourceUploadId: uploadId, ...SUGGESTED });
    }

    // Skip skills the person already has (any spelling of case), so a second upload does not double them.
    const existing = await tx
      .select({ name: sql<string>`lower(${skills.name})` })
      .from(skills)
      .where(sql`${skills.reviewStatus} <> 'rejected'`);
    const have = new Set(existing.map((x) => x.name));
    const newSkills = r.skills.filter((s) => !have.has(s.toLowerCase()));
    if (newSkills.length) {
      await tx.insert(skills).values(newSkills.map((name) => ({ userId, name, sourceUploadId: uploadId, ...SUGGESTED })));
    }

    for (const c of r.certifications) {
      await tx.insert(certifications).values({ userId, ...c, sourceUploadId: uploadId, ...SUGGESTED });
    }
    for (const p of r.projects) {
      await tx.insert(projects).values({ userId, ...p, sourceUploadId: uploadId, ...SUGGESTED });
    }

    const c = r.contact;
    if (c.fullName || c.email || c.phone || c.city || c.region || c.country || c.links.length) {
      const suggested = { ...c, sourceUploadId: uploadId };
      await tx
        .insert(profileContact)
        .values({ userId, suggested })
        .onConflictDoUpdate({ target: profileContact.userId, set: { suggested } });
    }

    await tx.update(uploads).set({ droppedCount, updatedAt: new Date() }).where(eq(uploads.id, uploadId));

    return {
      jobs: r.jobs.length,
      facts,
      education: r.education.length,
      skills: newSkills.length,
      certifications: r.certifications.length,
      projects: r.projects.length,
    };
  });
}

/** When a file is deleted, its unconfirmed suggestions go with it. Confirmed items stay; they are the person's now. */
export async function discardSuggestionsFrom(db: DatabaseHandle, userId: string, uploadId: string): Promise<void> {
  await withUser(db, userId, async (tx) => {
    await tx.delete(profileFacts).where(and(eq(profileFacts.sourceUploadId, uploadId), eq(profileFacts.status, "suggested")));
    for (const t of [employmentRecords, educationRecords, skills, projects, certifications]) {
      await tx.delete(t).where(and(eq(t.sourceUploadId, uploadId), eq(t.reviewStatus, "suggested")));
    }
    await tx
      .update(profileContact)
      .set({ suggested: null })
      .where(sql`${profileContact.suggested}->>'sourceUploadId' = ${uploadId}`);
  });
}
