import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError } from "../api.ts";

// ---------- Shapes from GET /api/profile ----------

type Review = "suggested" | "user_confirmed" | "rejected";
interface Fact {
  id: string;
  text: string;
  status: Review;
  origin: string;
}
interface Job {
  id: string;
  employer: string;
  title: string;
  location: string | null;
  employmentType: string | null;
  experienceKind: string;
  startYear: number | null;
  startMonth: number | null;
  endYear: number | null;
  endMonth: number | null;
  isCurrent: boolean;
  reviewStatus: Review;
  facts: Fact[];
}
interface Education {
  id: string;
  institution: string;
  credential: string | null;
  fieldOfStudy: string | null;
  status: string;
  completionYear: number | null;
  completionMonth: number | null;
  reviewStatus: Review;
}
interface Skill {
  id: string;
  name: string;
  reviewStatus: Review;
}
interface Cert {
  id: string;
  name: string;
  issuer: string | null;
  issueYear: number | null;
  expiryYear: number | null;
  reviewStatus: Review;
}
interface Project {
  id: string;
  name: string;
  description: string | null;
  reviewStatus: Review;
}
interface Contact {
  legalName: string | null;
  preferredName: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  suggested: {
    fullName: string | null;
    email: string | null;
    phone: string | null;
    city: string | null;
    region: string | null;
    country: string | null;
  } | null;
}
export interface ProfileData {
  contact: Contact | null;
  jobs: Job[];
  generalFacts: Fact[];
  education: Education[];
  skills: Skill[];
  certifications: Cert[];
  projects: Project[];
}

// ---------- Field descriptions drive every edit and add form ----------

type Value = string | number | boolean | null;
interface Field {
  key: string;
  label: string;
  type: "text" | "textarea" | "year" | "month" | "select" | "checkbox";
  required?: boolean;
  options?: [string, string][];
  hint?: string;
  /** Hide this field while another field has this value (e.g. end date while current). */
  hiddenWhen?: [string, Value];
}

const MONTHS: [string, string][] = [
  ["", "Month not known"],
  ...["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map(
    (m, i): [string, string] => [String(i + 1), m],
  ),
];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const FIELDS: Record<string, Field[]> = {
  employment: [
    { key: "title", label: "Job title", type: "text", required: true },
    { key: "employer", label: "Employer or organisation", type: "text", required: true },
    { key: "location", label: "Location", type: "text", hint: "Optional. City, or Remote." },
    {
      key: "employmentType",
      label: "Type of work",
      type: "select",
      options: [
        ["", "Not stated"],
        ["full_time", "Full time"],
        ["part_time", "Part time"],
        ["contract", "Contract"],
        ["temporary", "Temporary"],
        ["internship", "Internship"],
        ["self_employed", "Self-employed"],
        ["volunteer", "Volunteer"],
      ],
    },
    {
      key: "experienceKind",
      label: "Kind of experience",
      type: "select",
      options: [
        ["professional", "Paid work or military"],
        ["volunteer", "Volunteer"],
        ["academic", "School or training"],
        ["personal_project", "Personal project"],
        ["self_taught", "Self-taught"],
      ],
    },
    { key: "startMonth", label: "Start month", type: "month" },
    { key: "startYear", label: "Start year", type: "year" },
    { key: "isCurrent", label: "I still do this", type: "checkbox" },
    { key: "endMonth", label: "End month", type: "month", hiddenWhen: ["isCurrent", true] },
    { key: "endYear", label: "End year", type: "year", hiddenWhen: ["isCurrent", true] },
  ],
  education: [
    { key: "institution", label: "School, college or training provider", type: "text", required: true },
    { key: "credential", label: "Qualification", type: "text", hint: "Optional. For example: certificate, diploma, degree." },
    { key: "fieldOfStudy", label: "Subject", type: "text" },
    {
      key: "status",
      label: "Status",
      type: "select",
      options: [
        ["not_stated", "Not stated"],
        ["completed", "Finished"],
        ["in_progress", "Still studying"],
        ["not_completed", "Did not finish"],
      ],
    },
    { key: "completionMonth", label: "Month", type: "month" },
    { key: "completionYear", label: "Year", type: "year" },
  ],
  skill: [{ key: "name", label: "Skill", type: "text", required: true }],
  certification: [
    { key: "name", label: "Certification or licence", type: "text", required: true },
    { key: "issuer", label: "Issued by", type: "text" },
    { key: "issueYear", label: "Year issued", type: "year" },
    { key: "expiryYear", label: "Expiry year", type: "year", hint: "Leave empty if it does not expire." },
  ],
  project: [
    { key: "name", label: "Project name", type: "text", required: true },
    { key: "description", label: "What you did", type: "textarea" },
  ],
  fact: [{ key: "text", label: "Achievement or duty", type: "textarea", required: true, hint: "Your own words. Only include numbers you can stand behind." }],
  contact: [
    { key: "legalName", label: "Full name", type: "text" },
    { key: "preferredName", label: "Name you go by", type: "text", hint: "Optional." },
    { key: "email", label: "Email", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "city", label: "City", type: "text" },
    { key: "region", label: "State or region", type: "text" },
    { key: "country", label: "Country", type: "text" },
  ],
};

const EMPTY: Record<string, Record<string, Value>> = {
  employment: { title: "", employer: "", location: null, employmentType: null, experienceKind: "professional", startMonth: null, startYear: null, isCurrent: false, endMonth: null, endYear: null },
  education: { institution: "", credential: null, fieldOfStudy: null, status: "not_stated", completionMonth: null, completionYear: null },
  skill: { name: "" },
  certification: { name: "", issuer: null, issueYear: null, expiryYear: null },
  project: { name: "", description: null },
  fact: { text: "" },
};

/** Only the fields the server accepts, in the types it expects. */
function payload(kind: string, values: Record<string, Value>): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const f of FIELDS[kind]!) {
    let v = values[f.key] ?? null;
    if (f.hiddenWhen && values[f.hiddenWhen[0]] === f.hiddenWhen[1]) v = null;
    if (f.type === "year" || f.type === "month") v = v === "" || v === null ? null : Number(v);
    else if (f.type === "checkbox") v = Boolean(v);
    else if (f.type === "select" && v === "") v = null;
    else if (typeof v === "string") v = f.required ? v : v.trim() || null;
    out[f.key] = v;
  }
  return out;
}

function ItemForm({
  kind,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  kind: string;
  initial: Record<string, Value>;
  submitLabel: string;
  onSubmit: (values: Record<string, Value>) => Promise<void>;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, Value>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const first = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => first.current?.focus(), []);

  const fields = FIELDS[kind]!;
  const set = (k: string, v: Value) => setValues((old) => ({ ...old, [k]: v }));

  return (
    <form
      className="item-form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSubmit(values);
        } catch (err) {
          setError(err instanceof ApiError ? err.message : "That did not save. Try again.");
          setBusy(false);
        }
      }}
    >
      <div className="form-grid">
        {fields.map((f, i) => {
          if (f.hiddenWhen && values[f.hiddenWhen[0]] === f.hiddenWhen[1]) return null;
          const fid = `${id}-${f.key}`;
          const hintId = f.hint ? `${fid}-hint` : undefined;
          const v = values[f.key];
          const common = {
            id: fid,
            "aria-describedby": [hintId, error ? `${id}-err` : undefined].filter(Boolean).join(" ") || undefined,
            ...(i === 0 ? { ref: first } : {}),
          };
          if (f.type === "checkbox") {
            return (
              <div key={f.key} className="field field-check">
                <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(f.key, e.currentTarget.checked)} {...common} />
                <label htmlFor={fid}>{f.label}</label>
              </div>
            );
          }
          return (
            <div key={f.key} className={`field field-${f.type}`}>
              <label htmlFor={fid}>
                {f.label}
                {f.required && <span className="req"> (needed)</span>}
              </label>
              {f.type === "textarea" ? (
                <textarea rows={3} value={String(v ?? "")} onChange={(e) => set(f.key, e.currentTarget.value)} {...common} />
              ) : f.type === "select" || f.type === "month" ? (
                <select value={v === null || v === undefined ? "" : String(v)} onChange={(e) => set(f.key, e.currentTarget.value)} id={fid} aria-describedby={common["aria-describedby"]}>
                  {(f.type === "month" ? MONTHS : f.options!).map(([val, text]) => (
                    <option key={val} value={val}>
                      {text}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  inputMode={f.type === "year" ? "numeric" : undefined}
                  maxLength={f.type === "year" ? 4 : undefined}
                  autoComplete="off"
                  value={v === null || v === undefined ? "" : String(v)}
                  onChange={(e) => set(f.key, f.type === "year" ? e.currentTarget.value.replace(/\D/g, "") : e.currentTarget.value)}
                  {...common}
                />
              )}
              {f.hint && (
                <p id={hintId} className="muted small hint">
                  {f.hint}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <p id={`${id}-err`} className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------- Display helpers ----------

function when(month: number | null, year: number | null): string | null {
  if (year === null) return null;
  return month ? `${SHORT_MONTHS[month - 1]} ${year}` : String(year);
}
export function dateRange(j: Pick<Job, "startMonth" | "startYear" | "endMonth" | "endYear" | "isCurrent">): string {
  const from = when(j.startMonth, j.startYear);
  const to = j.isCurrent ? "now" : when(j.endMonth, j.endYear);
  if (!from && !to) return "Dates not given";
  return `${from ?? "Start not given"} to ${to ?? "end not given"}`;
}
const EDU_STATUS: Record<string, string> = {
  completed: "Finished",
  in_progress: "Still studying",
  not_completed: "Did not finish",
  not_stated: "",
};

function StatusPill({ status }: { status: Review }) {
  return status === "suggested" ? (
    <span className="pill pill-check">Check this</span>
  ) : (
    <span className="pill pill-working">Confirmed</span>
  );
}

// ---------- The review screen ----------

interface Notice {
  text: string;
  undo?: () => Promise<void>;
}

export function ProfileReview({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // "kind:id" or "add:kind[:ownerId]"
  const [notice, setNotice] = useState<Notice | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = async () => {
    try {
      setData((await api<{ profile: ProfileData }>("/api/profile")).profile);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : "Could not load your profile.");
    }
  };
  useEffect(() => {
    void load();
  }, [refreshKey]);

  const act = async (fn: () => Promise<unknown>, done: Notice | null) => {
    setActionError(null);
    try {
      await fn();
      setNotice(done);
      setEditing(null);
      await load();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "That did not work. Try again.");
    }
  };
  const review = (kind: string, id: string, status: Review, query = "") =>
    api(`/api/profile/${kind}/${id}/review${query}`, { body: { status } });
  const confirm = (kind: string, id: string, label: string, query = "") =>
    act(() => review(kind, id, "user_confirmed", query), { text: `Confirmed ${label}.` });
  const remove = (kind: string, id: string, label: string, was: Review) =>
    act(() => review(kind, id, "rejected"), {
      text: `Removed ${label}.`,
      undo: () => act(() => review(kind, id, was), { text: `Put back ${label}.` }),
    });
  /** For forms: errors go back to the form so it can show them next to the fields. */
  const submit = async (fn: () => Promise<unknown>, done: Notice) => {
    setActionError(null);
    await fn();
    setNotice(done);
    setEditing(null);
    await load();
  };
  const save = (kind: string, id: string, label: string) => (values: Record<string, Value>) =>
    submit(() => api(`/api/profile/${kind}/${id}`, { method: "PATCH", body: payload(kind, values) }), { text: `Saved ${label}.` });
  const add = (kind: string, extra: Record<string, Value> = {}) => (values: Record<string, Value>) =>
    submit(() => api(`/api/profile/${kind}`, { body: { ...payload(kind, values), ...extra } }), { text: "Added." });

  if (loadError) return <p className="field-error" role="alert">{loadError}</p>;
  if (!data) return <p aria-live="polite">Loading your profile…</p>;

  const pending =
    data.jobs.filter((j) => j.reviewStatus === "suggested").length +
    data.jobs.reduce((n, j) => n + j.facts.filter((f) => f.status === "suggested").length, 0) +
    [data.education, data.skills, data.certifications, data.projects].reduce(
      (n, list) => n + list.filter((x) => x.reviewStatus === "suggested").length,
      0,
    ) +
    (data.contact?.suggested ? 1 : 0);

  /** Confirm / Edit / Remove for one item. */
  const Actions = ({ kind, id, label, status, confirmLabel, query }: { kind: string; id: string; label: string; status: Review; confirmLabel?: string; query?: string }) => (
    <div className="row-actions">
      {status === "suggested" && (
        <button type="button" className="btn btn-primary" onClick={() => void confirm(kind, id, label, query)} aria-label={`${confirmLabel ?? "Confirm"}: ${label}`}>
          {confirmLabel ?? "Confirm"}
        </button>
      )}
      <button type="button" className="btn" onClick={() => setEditing(`${kind}:${id}`)} aria-label={`Edit ${label}`}>
        Edit
      </button>
      <button type="button" className="btn btn-quiet" onClick={() => void remove(kind, id, label, status)} aria-label={`Remove ${label}`}>
        Remove
      </button>
    </div>
  );

  const AddButton = ({ target, text }: { target: string; text: string }) =>
    editing === target ? null : (
      <button type="button" className="btn btn-add" onClick={() => setEditing(target)}>
        {text}
      </button>
    );

  const c = data.contact;
  const sug = c?.suggested;

  return (
    <div className="review">
      <div className={`review-status ${pending ? "has-pending" : ""}`} role="status" aria-live="polite">
        {pending > 0 ? (
          <>
            <strong>{pending === 1 ? "1 thing to check" : `${pending} things to check`}</strong>
            <span>
              We read these from your file. Confirm what is right, edit what is not, remove what does not belong. Only
              confirmed items are ever used.
            </span>
          </>
        ) : (
          <span>Everything here is confirmed. Add anything that is missing.</span>
        )}
      </div>
      <div className="notice-line" aria-live="polite">
        {notice && (
          <p className="small">
            {notice.text}{" "}
            {notice.undo && (
              <button type="button" className="link-btn" onClick={() => void notice.undo?.()}>
                Undo
              </button>
            )}
          </p>
        )}
      </div>
      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}

      {/* Contact */}
      <section aria-labelledby="contact-h" className="card">
        <h2 id="contact-h">Contact details</h2>
        {editing === "contact" ? (
          <ItemForm
            kind="contact"
            submitLabel="Save contact details"
            initial={{
              legalName: c?.legalName ?? sug?.fullName ?? "",
              preferredName: c?.preferredName ?? "",
              email: c?.email ?? sug?.email ?? "",
              phone: c?.phone ?? sug?.phone ?? "",
              city: c?.city ?? sug?.city ?? "",
              region: c?.region ?? sug?.region ?? "",
              country: c?.country ?? sug?.country ?? "",
            }}
            onSubmit={(v) => submit(() => api("/api/profile/contact", { method: "PUT", body: payload("contact", v) }), { text: "Saved contact details." })}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <>
            {sug && (
              <div className="suggestion">
                <p className="small">
                  <StatusPill status="suggested" /> From your file:
                </p>
                <p>{[sug.fullName, sug.email, sug.phone, [sug.city, sug.region, sug.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</p>
                <div className="row-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setEditing("contact")}>
                    Check and use these
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => void act(() => api("/api/profile/contact/dismiss", { body: {} }), { text: "Dismissed the contact details from your file." })}>
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            {c && (c.legalName || c.preferredName || c.email || c.phone) ? (
              <div className="item">
                <p className="item-title">{c.legalName && c.preferredName ? `${c.legalName} (${c.preferredName})` : c.preferredName || c.legalName}</p>
                <p className="muted small">{[c.email, c.phone, [c.city, c.region, c.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</p>
                <div className="row-actions">
                  <button type="button" className="btn" onClick={() => setEditing("contact")}>
                    Edit contact details
                  </button>
                </div>
              </div>
            ) : (
              !sug && (
                <button type="button" className="btn btn-add" onClick={() => setEditing("contact")}>
                  Add contact details
                </button>
              )
            )}
          </>
        )}
      </section>

      {/* Work */}
      <section aria-labelledby="work-h" className="card">
        <h2 id="work-h">Work and volunteering</h2>
        <p className="muted small">Paid work, volunteering, military service, freelance and caring work all count.</p>
        <ul className="items">
          {data.jobs.map((j) => {
            const label = `${j.title} at ${j.employer}`;
            const suggestedFacts = j.facts.filter((f) => f.status === "suggested").length;
            return (
              <li key={j.id} className={`item item-${j.reviewStatus}`}>
                {editing === `employment:${j.id}` ? (
                  <ItemForm kind="employment" initial={{ ...j, facts: null }} submitLabel="Save job" onSubmit={save("employment", j.id, label)} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div className="item-head">
                      <h3 className="item-title">{j.title}</h3>
                      <StatusPill status={j.reviewStatus} />
                    </div>
                    <p className="item-sub">{j.employer}{j.location ? `, ${j.location}` : ""}</p>
                    <p className="muted small">{dateRange(j)}</p>
                    <Actions
                      kind="employment"
                      id={j.id}
                      label={label}
                      status={j.reviewStatus}
                      confirmLabel={suggestedFacts ? `Confirm job and ${suggestedFacts === 1 ? "its achievement" : `all ${suggestedFacts} achievements`}` : "Confirm job"}
                      query={suggestedFacts ? "?andFacts=1" : ""}
                    />
                  </>
                )}
                {(j.facts.length > 0 || editing === `add:fact:${j.id}`) && (
                  <ul className="facts" aria-label={`Achievements for ${label}`}>
                    {j.facts.map((f) => (
                      <li key={f.id} className={`fact fact-${f.status}`}>
                        {editing === `fact:${f.id}` ? (
                          <ItemForm kind="fact" initial={{ text: f.text }} submitLabel="Save" onSubmit={save("fact", f.id, "the achievement")} onCancel={() => setEditing(null)} />
                        ) : (
                          <>
                            <p>
                              {f.text} {f.status === "suggested" && <span className="pill pill-check">Check this</span>}
                            </p>
                            <Actions kind="fact" id={f.id} label={`"${f.text}"`} status={f.status} />
                          </>
                        )}
                      </li>
                    ))}
                    {editing === `add:fact:${j.id}` && (
                      <li className="fact">
                        <ItemForm kind="fact" initial={EMPTY.fact!} submitLabel="Add achievement" onSubmit={add("fact", { ownerType: "employment", ownerId: j.id })} onCancel={() => setEditing(null)} />
                      </li>
                    )}
                  </ul>
                )}
                <AddButton target={`add:fact:${j.id}`} text="Add an achievement" />
              </li>
            );
          })}
        </ul>
        {editing === "add:employment" ? (
          <ItemForm kind="employment" initial={EMPTY.employment!} submitLabel="Add job" onSubmit={add("employment")} onCancel={() => setEditing(null)} />
        ) : (
          <AddButton target="add:employment" text="Add a job or role" />
        )}
      </section>

      {/* Education */}
      <section aria-labelledby="edu-h" className="card">
        <h2 id="edu-h">Education and training</h2>
        <p className="muted small">Courses, apprenticeships, certificates and degrees. None of it is required.</p>
        <ul className="items">
          {data.education.map((e) => {
            const label = e.credential ? `${e.credential}, ${e.institution}` : e.institution;
            return (
              <li key={e.id} className={`item item-${e.reviewStatus}`}>
                {editing === `education:${e.id}` ? (
                  <ItemForm kind="education" initial={{ ...e }} submitLabel="Save" onSubmit={save("education", e.id, label)} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div className="item-head">
                      <h3 className="item-title">{e.institution}</h3>
                      <StatusPill status={e.reviewStatus} />
                    </div>
                    <p className="item-sub">{[e.credential, e.fieldOfStudy].filter(Boolean).join(", ") || "Qualification not given"}</p>
                    <p className="muted small">{[EDU_STATUS[e.status], when(e.completionMonth, e.completionYear)].filter(Boolean).join(" · ") || "Dates not given"}</p>
                    <Actions kind="education" id={e.id} label={label} status={e.reviewStatus} />
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {editing === "add:education" ? (
          <ItemForm kind="education" initial={EMPTY.education!} submitLabel="Add" onSubmit={add("education")} onCancel={() => setEditing(null)} />
        ) : (
          <AddButton target="add:education" text="Add school or training" />
        )}
      </section>

      {/* Skills */}
      <section aria-labelledby="skills-h" className="card">
        <h2 id="skills-h">Skills</h2>
        <ul className="items skills">
          {data.skills.map((s) => (
            <li key={s.id} className={`item item-${s.reviewStatus}`}>
              {editing === `skill:${s.id}` ? (
                <ItemForm kind="skill" initial={{ name: s.name }} submitLabel="Save" onSubmit={save("skill", s.id, s.name)} onCancel={() => setEditing(null)} />
              ) : (
                <div className="skill-row">
                  <span className="item-title">{s.name}</span>
                  <StatusPill status={s.reviewStatus} />
                  <Actions kind="skill" id={s.id} label={s.name} status={s.reviewStatus} />
                </div>
              )}
            </li>
          ))}
        </ul>
        {editing === "add:skill" ? (
          <ItemForm kind="skill" initial={EMPTY.skill!} submitLabel="Add skill" onSubmit={add("skill")} onCancel={() => setEditing(null)} />
        ) : (
          <AddButton target="add:skill" text="Add a skill" />
        )}
      </section>

      {/* Certifications */}
      <section aria-labelledby="cert-h" className="card">
        <h2 id="cert-h">Certifications and licences</h2>
        <ul className="items">
          {data.certifications.map((ct) => (
            <li key={ct.id} className={`item item-${ct.reviewStatus}`}>
              {editing === `certification:${ct.id}` ? (
                <ItemForm kind="certification" initial={{ ...ct }} submitLabel="Save" onSubmit={save("certification", ct.id, ct.name)} onCancel={() => setEditing(null)} />
              ) : (
                <>
                  <div className="item-head">
                    <h3 className="item-title">{ct.name}</h3>
                    <StatusPill status={ct.reviewStatus} />
                  </div>
                  <p className="muted small">
                    {[ct.issuer, ct.issueYear ? `issued ${ct.issueYear}` : null, ct.expiryYear ? `expires ${ct.expiryYear}` : null].filter(Boolean).join(" · ") || "Details not given"}
                  </p>
                  <Actions kind="certification" id={ct.id} label={ct.name} status={ct.reviewStatus} />
                </>
              )}
            </li>
          ))}
        </ul>
        {editing === "add:certification" ? (
          <ItemForm kind="certification" initial={EMPTY.certification!} submitLabel="Add" onSubmit={add("certification")} onCancel={() => setEditing(null)} />
        ) : (
          <AddButton target="add:certification" text="Add a certification or licence" />
        )}
      </section>

      {/* Projects */}
      <section aria-labelledby="proj-h" className="card">
        <h2 id="proj-h">Projects</h2>
        <p className="muted small">School, personal or community projects you want to show.</p>
        <ul className="items">
          {data.projects.map((p) => (
            <li key={p.id} className={`item item-${p.reviewStatus}`}>
              {editing === `project:${p.id}` ? (
                <ItemForm kind="project" initial={{ ...p }} submitLabel="Save" onSubmit={save("project", p.id, p.name)} onCancel={() => setEditing(null)} />
              ) : (
                <>
                  <div className="item-head">
                    <h3 className="item-title">{p.name}</h3>
                    <StatusPill status={p.reviewStatus} />
                  </div>
                  {p.description && <p className="small">{p.description}</p>}
                  <Actions kind="project" id={p.id} label={p.name} status={p.reviewStatus} />
                </>
              )}
            </li>
          ))}
        </ul>
        {editing === "add:project" ? (
          <ItemForm kind="project" initial={EMPTY.project!} submitLabel="Add" onSubmit={add("project")} onCancel={() => setEditing(null)} />
        ) : (
          <AddButton target="add:project" text="Add a project" />
        )}
      </section>
    </div>
  );
}
