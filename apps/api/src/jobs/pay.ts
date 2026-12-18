// Only compare amounts in dollars. Preserve the original sentence for review.
const amount = String.raw`(\d[\d,]{0,14}(?:\.\d{1,4})?)\s*([kK]?)`;
const pattern = new RegExp(
  String.raw`(\$|\bUSD\s+)?${amount}(?:\s*(?:[-\u2013\u2014]|to)\s*(?:\$|USD\s*)?${amount})?\s*(?:(?:\/|per\s+|a\s+|an\s+)?(hourly|hours?|hrs?|monthly|months?|mo|annually|annual|annum|yearly|years?|yr)\b)?`,
  "gi",
);

interface Pay {
  top: number | null;
  label: string;
  quote: string;
}

function parseLine(line: string, structured: boolean, monthlyHint: boolean): Pay | null {
  for (const m of line.matchAll(pattern)) {
    const [, currency, start, k1, end, k2, period] = m;
    const before = line.slice(Math.max(0, m.index - 64), m.index).trimEnd();
    if (/\b(?:CAD|EUR|GBP|AUD|C|A)$/.test(before) || /^(?:CAD|EUR|GBP|AUD)\b/i.test(line)) continue;
    if (!currency && !structured && /\$|USD/i.test(line)) continue;
    if (!currency && !structured && !/^(?:USD|salary|pay|compensation|rate)\b/i.test(line)) continue;
    if (!currency && !period && !end && !k1) continue;
    if (!currency && /^\s*(?:years?|experience|%)\b/i.test(line.slice(m.index + m[0].length))) continue;
    if (/\b(?:bonus|stipend|allowance|reimbursement)\s*(?:of|:)?$/i.test(before) ||
        /^\s*(?:sign.on|bonus|stipend|allowance|reimbursement|equity)\b/i.test(line.slice(m.index + m[0].length))) continue;
    const n = (v: string, k?: string) => Number(v.replaceAll(",", "")) * (k ? 1000 : 1);
    const low = n(start!, k1 || k2);
    const high = end ? n(end, k2 || k1) : low;
    if (!Number.isFinite(high) || low > high || low < 0) continue;
    const unit = period?.toLowerCase() ?? "";
    const hourly = unit.startsWith("h") || (!unit.startsWith("mo") && high < 200);
    const monthly = unit.startsWith("mo") || (high >= 200 && high <= 20000 && (!unit || monthlyHint));
    const factor = hourly ? 1 : monthly ? 12 / 2080 : 1 / 2080;
    const money = (value: number) => "$" + (value * factor).toFixed(2);
    const upTo = !end && /up to|max(?:imum)?/i.test(before);
    const from = !end && /(?:starting (?:at|from)|at least|minimum(?: pay)?|from)[: ]*$/i.test(before);
    const label = (upTo ? "Up to " : from ? "From " : "") + money(low) + (end ? " to " + money(high) : "") + "/hr";
    return { top: from ? null : high * factor, label, quote: line };
  }
  return null;
}

export function parsePay(payText: string | null | undefined, sentences: string[]): Pay | null {
  const monthly = sentences.find(s => /monthly|per month|\/mo\b/i.test(s) && (/\$|USD|salary|pay|compensation/i.test(s) || /^monthly[. :]?$/i.test(s)));
  const structured = payText && parseLine(payText, true, Boolean(monthly) || /monthly/i.test(payText));
  if (monthly) {
    const fromText = parseLine(monthly, false, true);
    if (fromText && (!structured || fromText.top === structured.top)) return fromText;
  }
  if (structured) return structured;
  for (const sentence of sentences) {
    if (!/\$|USD|salary|compensation|pay rate/i.test(sentence)) continue;
    const parsed = parseLine(sentence, false, /monthly/i.test(sentence));
    if (parsed) return parsed;
  }
  return null;
}
