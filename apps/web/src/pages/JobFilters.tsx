export interface JobFilters {
  homeState?: string | null;
  timeZone?: string | null;
  excludeIndustries?: string[];
  excludeKeywords?: string[];
  maxYearsRequired?: number | null;
  minHourly?: number | null;
  maxAgeDays?: number;
}

const industries = [
  ["healthcare", "Healthcare"],
  ["education", "Education and children"],
  ["government", "Government and defense"],
  ["banking", "Banking and financial services"],
  ["gaming", "Gaming and gambling"],
] as const;

export function readFilters(form: HTMLFormElement): JobFilters {
  const fields = new FormData(form);
  const value = (key: string) => String(fields.get(key) ?? "").trim();
  return {
    homeState: value("homeState") || null,
    timeZone: value("timeZone") || null,
    excludeIndustries: fields.getAll("industry").map(String),
    excludeKeywords: [...new Set(value("excludeKeywords").split(/[,\n]/).map(s => s.trim()).filter(Boolean))],
    maxYearsRequired: value("maxYearsRequired") ? Number(value("maxYearsRequired")) : null,
    minHourly: value("minHourly") ? Number(value("minHourly")) : null,
    maxAgeDays: Number(value("maxAgeDays")),
  };
}

export function JobFilters({ prefs }: { prefs: JobFilters }) {
  return (
    <fieldset className="job-filters">
      <legend>Eligibility and deal-breakers</legend>
      <p className="muted small">We check the posting itself. Add your state and time zone to catch remote jobs with restrictions.</p>
      <div className="form-grid">
        <label className="field">Home state
          <input type="text" name="homeState" maxLength={30} placeholder="State or code" defaultValue={prefs.homeState ?? ""} />
        </label>
        <label className="field">Time zone
          <select name="timeZone" defaultValue={prefs.timeZone ?? ""}>
            <option value="">Flag for review</option>
            {["Eastern", "Central", "Mountain", "Pacific", "Alaska", "Hawaii"].map(zone => <option key={zone}>{zone}</option>)}
          </select>
        </label>
        <label className="field">Minimum pay ($/hr)
          <input type="number" name="minHourly" min="0" max="1000000" step="0.01" defaultValue={prefs.minHourly ?? ""} placeholder="Any" />
        </label>
        <label className="field">Maximum age (days)
          <input type="number" name="maxAgeDays" min="1" max="3650" required defaultValue={prefs.maxAgeDays ?? 21} />
        </label>
        <label className="field">Maximum required experience (years)
          <input type="number" name="maxYearsRequired" min="0" max="99" defaultValue={prefs.maxYearsRequired ?? ""} placeholder="Any" />
        </label>
      </div>
      <p className="muted small">At your experience limit, a job moves to Stretch. Missing dates or pay stay visible. Commute checks compare city names.</p>
      <fieldset>
        <legend>Industries to exclude</legend>
        {industries.map(([value, label]) => (
          <label key={value} className="field field-check">
            <input type="checkbox" name="industry" value={value} defaultChecked={prefs.excludeIndustries?.includes(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="field">Exclude keywords (separate with commas)
        <textarea name="excludeKeywords" rows={2} defaultValue={prefs.excludeKeywords?.join(", ")} placeholder="Example: commission only, overnight" />
      </label>
    </fieldset>
  );
}
