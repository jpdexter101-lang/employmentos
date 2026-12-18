import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, openDatabase, withUser, type DatabaseHandle } from "./client.ts";
import { createProfileRepo } from "./profile-repo.ts";
import { ALL_TABLES, PERSON_TABLES } from "./schema.ts";
import { findOrCreateUser } from "./users.ts";

/** Resolve to the full error text (the query wrapper puts the database's own message in `cause`). */
async function caught(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const parts: string[] = [];
    for (let cur: unknown = e; cur instanceof Error; cur = cur.cause) parts.push(cur.message);
    return parts.join(" | ");
  }
  throw new Error("expected the operation to be refused, but it succeeded");
}

let db: DatabaseHandle;
beforeAll(async () => {
  db = await openDatabase();
});
afterAll(async () => {
  await db?.close();
});

describe("[T02] database: migrations", () => {
  it("applies every migration once and is a no-op the second time", async () => {
    const again = await migrate(db.pg);
    expect(again).toEqual([]);
    const { rows } = await db.pg.query<{ name: string }>("SELECT name FROM _migrations");
    expect(rows.map((r) => r.name)).toContain("0001_users_and_profile.sql");
  });

  it("typed schema matches the real tables column for column", async () => {
    for (const table of Object.values(ALL_TABLES)) {
      const name = getTableName(table);
      const { rows } = await db.pg.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name = $1",
        [name],
      );
      const inDb = rows.map((r) => r.column_name).sort();
      const inCode = Object.values(getTableColumns(table))
        .map((c) => c.name)
        .sort();
      expect(inCode, `table ${name}`).toEqual(inDb);
    }
  });
});

describe("[T02] database: one person can never see another person's data", () => {
  let alice: string;
  let bob: string;

  beforeAll(async () => {
    alice = (await findOrCreateUser(db, "alice@example.test")).user.id;
    bob = (await findOrCreateUser(db, "bob@example.test")).user.id;
    // Give Alice one row in every person-owned table (system access, like a seed).
    await db.pg.exec(`
      INSERT INTO profile_contact (user_id, legal_name) VALUES ('${alice}', 'Alice Example');
      INSERT INTO employment_records (user_id, employer, title) VALUES ('${alice}', 'Example Co', 'Support Tech');
      INSERT INTO education_records (user_id, institution) VALUES ('${alice}', 'Example Community College');
      INSERT INTO skills (user_id, name) VALUES ('${alice}', 'Linux');
      INSERT INTO projects (user_id, name) VALUES ('${alice}', 'Home lab');
      INSERT INTO certifications (user_id, name) VALUES ('${alice}', 'Example Cert');
      INSERT INTO work_preferences (user_id) VALUES ('${alice}');
      INSERT INTO profile_facts (user_id, owner_type, text, origin) VALUES ('${alice}', 'general', 'Fixed printers', 'user_typed');
      INSERT INTO profile_snapshots (user_id, version, content, sha256)
        VALUES ('${alice}', 1, '{}'::jsonb, '${"a".repeat(64)}');
      INSERT INTO agent_actions (user_id, task, prompt_version, provider, model, status)
        VALUES ('${alice}', 'extract_resume', 'v1', 'fixture', 'fixture', 'ok');
      INSERT INTO uploads (user_id, original_name, media_type, size_bytes, sha256)
        VALUES ('${alice}', 'resume.pdf', 'application/pdf', 100, '${"b".repeat(64)}');
      INSERT INTO resume_versions (user_id, kind, status) VALUES ('${alice}', 'base', 'draft');
      INSERT INTO job_boards (id, ats, token, name) VALUES ('00000000-0000-4000-8000-000000000001', 'greenhouse', 'example', 'Example Co');
      INSERT INTO job_postings (id, board_id, external_id, title, company)
        VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', '1', 'Clerk', 'Example Co');
      INSERT INTO job_follows (user_id, board_id) VALUES ('${alice}', '00000000-0000-4000-8000-000000000001');
      INSERT INTO job_matches (user_id, posting_id, tier, score) VALUES ('${alice}', '00000000-0000-4000-8000-000000000002', 'close', 0.5);
      INSERT INTO applications (user_id, posting_id) VALUES ('${alice}', '00000000-0000-4000-8000-000000000002');
    `);
  });

  for (const tableName of Object.keys(PERSON_TABLES)) {
    it(`${tableName}: Alice sees her row, Bob sees none of hers`, async () => {
      const countAlices = sql.raw(`SELECT count(*)::int AS n FROM ${tableName} WHERE user_id = '${alice}'`);
      const aliceRows = await withUser(db, alice, (tx) => tx.execute(countAlices));
      const bobRows = await withUser(db, bob, (tx) => tx.execute(countAlices));
      expect((aliceRows.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(1);
      expect((bobRows.rows[0] as { n: number }).n).toBe(0);
    });
  }

  it("Bob cannot change or delete Alice's rows", async () => {
    const updated = await withUser(db, bob, (tx) =>
      tx.execute(sql`UPDATE employment_records SET title = 'hacked' RETURNING id`),
    );
    const deleted = await withUser(db, bob, (tx) => tx.execute(sql`DELETE FROM skills RETURNING id`));
    expect(updated.rows).toHaveLength(0);
    expect(deleted.rows).toHaveLength(0);
    const { rows } = await db.pg.query<{ title: string }>("SELECT title FROM employment_records");
    expect(rows.map((r) => r.title)).not.toContain("hacked");
  });

  it("Bob cannot write a row that claims to be Alice's", async () => {
    const err = await caught(
      withUser(db, bob, (tx) =>
        tx.execute(sql`INSERT INTO skills (user_id, name) VALUES (${alice}::uuid, 'Planted')`),
      ),
    );
    expect(err).toMatch(/row-level security/i);
  });

  it("with no person set, the app role sees nothing at all", async () => {
    const n = await db.system.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE app_user`);
      const r = await tx.execute(sql`SELECT count(*)::int AS n FROM profile_facts`);
      return (r.rows[0] as { n: number }).n;
    });
    expect(n).toBe(0);
  });

  it("profile snapshots are append-only for the app", async () => {
    expect(
      await caught(withUser(db, alice, (tx) => tx.execute(sql`UPDATE profile_snapshots SET version = 2`))),
    ).toMatch(/permission denied/i);
    expect(await caught(withUser(db, alice, (tx) => tx.execute(sql`DELETE FROM profile_snapshots`)))).toMatch(
      /permission denied/i,
    );
  });

  it("an approved resume version can never be changed or deleted, but deleting the account still removes it", async () => {
    const erin = (await findOrCreateUser(db, "erin@example.test")).user.id;
    const inserted = await withUser(db, erin, (tx) =>
      tx.execute(sql`INSERT INTO resume_versions (user_id, kind, status, sha256, approved_at)
                     VALUES (${erin}::uuid, 'base', 'approved', ${"c".repeat(64)}, now()) RETURNING id`),
    );
    const id = (inserted.rows[0] as { id: string }).id;
    expect(await caught(withUser(db, erin, (tx) => tx.execute(sql`UPDATE resume_versions SET message = 'edited'`)))).toMatch(
      /cannot be changed/,
    );
    expect(await caught(withUser(db, erin, (tx) => tx.execute(sql`DELETE FROM resume_versions`)))).toMatch(/cannot be changed/);
    await db.pg.query("DELETE FROM users WHERE id = $1", [erin]);
    expect((await db.pg.query("SELECT 1 FROM resume_versions WHERE id = $1", [id])).rows).toHaveLength(0);
  });

  it("public jobs are readable by all but writable by none; a pasted job is private to its owner", async () => {
    const count = sql.raw("SELECT count(*)::int AS n FROM job_postings");
    expect(((await withUser(db, bob, (tx) => tx.execute(count))).rows[0] as { n: number }).n).toBe(1);
    expect(await caught(withUser(db, bob, (tx) => tx.execute(sql`UPDATE job_postings SET title = 'hacked'`)))).toMatch(/permission denied/i);
    expect(await caught(withUser(db, bob, (tx) => tx.execute(sql`INSERT INTO job_boards (ats, token, name) VALUES ('lever', 'x', 'X')`)))).toMatch(
      /permission denied/i,
    );
    expect(
      await caught(
        withUser(db, bob, (tx) =>
          tx.execute(sql`INSERT INTO job_postings (owner_id, title, company) VALUES (${alice}::uuid, 'Planted', 'X')`),
        ),
      ),
    ).toMatch(/row-level security/i);
    await withUser(db, alice, (tx) => tx.execute(sql`INSERT INTO job_postings (owner_id, title, company) VALUES (${alice}::uuid, 'My pasted job', 'Y')`));
    expect(((await withUser(db, alice, (tx) => tx.execute(count))).rows[0] as { n: number }).n).toBe(2);
    expect(((await withUser(db, bob, (tx) => tx.execute(count))).rows[0] as { n: number }).n).toBe(1);
    expect((await withUser(db, bob, (tx) => tx.execute(sql`DELETE FROM job_postings RETURNING id`))).rows).toHaveLength(0);
  });

  it("rejects a malformed user id before touching the database", async () => {
    await expect(withUser(db, "' OR 1=1 --", async () => 1)).rejects.toThrow(/UUID/);
  });
});

describe("[T02] database: profile facts and data checks", () => {
  let carol: string;
  let dan: string;
  const repo = () => createProfileRepo(db);

  beforeAll(async () => {
    carol = (await findOrCreateUser(db, "Carol@Example.test ")).user.id;
    dan = (await findOrCreateUser(db, "dan@example.test")).user.id;
  });

  it("normalises email and does not create the same person twice", async () => {
    const again = await findOrCreateUser(db, "carol@example.test");
    expect(again.created).toBe(false);
    expect(again.user.id).toBe(carol);
    await expect(findOrCreateUser(db, "not-an-email")).rejects.toThrow(/email/);
  });

  it("facts the person typed are confirmed; extracted or AI facts wait for review", async () => {
    const typed = await repo().addFact(carol, { ownerType: "general", text: "Ran the front desk", origin: "user_typed" });
    const extracted = await repo().addFact(carol, {
      ownerType: "general",
      text: "Managed 40 servers",
      origin: "extracted_from_upload",
    });
    const ai = await repo().addFact(carol, { ownerType: "general", text: "Led a team", origin: "ai_suggested" });
    expect(typed.status).toBe("user_confirmed");
    expect(extracted.status).toBe("suggested");
    expect(ai.status).toBe("suggested");

    const confirmed = await repo().listConfirmedFacts(carol);
    expect(confirmed.map((f) => f.text)).toEqual(["Ran the front desk"]);
  });

  it("confirming another person's fact does nothing", async () => {
    const fact = await repo().addFact(carol, { ownerType: "general", text: "Private", origin: "ai_suggested" });
    expect(await repo().setFactStatus(dan, fact.id, "user_confirmed")).toBeNull();
    expect((await repo().setFactStatus(carol, fact.id, "user_confirmed"))?.status).toBe("user_confirmed");
  });

  it("accepts partial dates and rejects impossible ones", async () => {
    const job = await repo().addEmployment(carol, {
      employer: "Corner Store",
      title: "Cashier",
      startYear: 2019,
      isCurrent: true,
    });
    expect(job.startMonth).toBeNull();
    await expect(
      repo().addEmployment(carol, { employer: "X", title: "Y", startYear: 2020, startMonth: 13 }),
    ).rejects.toThrow();
    await expect(
      repo().addEmployment(carol, { employer: "X", title: "Y", startMonth: 5 }),
    ).rejects.toThrow();
    await expect(
      repo().addEmployment(carol, { employer: "X", title: "Y", isCurrent: true, endYear: 2021 }),
    ).rejects.toThrow();
  });

  it("does not require a degree: education can be in progress or not completed", async () => {
    const ed = await repo().addEducation(carol, { institution: "Night school", status: "not_completed" });
    expect(ed.status).toBe("not_completed");
  });
});
