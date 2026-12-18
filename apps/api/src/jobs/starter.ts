import type { Ats } from "./sources.ts";

/**
 * The starter directory: employers whose public job boards answered when
 * checked on 2026-12-14. Everyone sees these. A person can add any other
 * Greenhouse, Lever or Ashby employer by pasting its careers link.
 *
 * Known limit: these boards lean toward tech and head-office roles. Most
 * warehouse, store, trade and care jobs are posted on sites with no free,
 * legal feed (see the proposal, section 8).
 */
export const STARTER_BOARDS: { ats: Ats; token: string; name: string; category: string }[] = [
  { ats: "greenhouse", token: "sweetgreen", name: "sweetgreen", category: "Restaurants and retail" },
  { ats: "greenhouse", token: "glossier", name: "Glossier", category: "Restaurants and retail" },
  { ats: "greenhouse", token: "carvana", name: "Carvana", category: "Cars and delivery" },
  { ats: "greenhouse", token: "doordashusa", name: "DoorDash", category: "Cars and delivery" },
  { ats: "greenhouse", token: "instacart", name: "Instacart", category: "Cars and delivery" },
  { ats: "greenhouse", token: "lyft", name: "Lyft", category: "Cars and delivery" },
  { ats: "greenhouse", token: "oscar", name: "Oscar Health", category: "Health" },
  { ats: "greenhouse", token: "zocdoc", name: "Zocdoc", category: "Health" },
  { ats: "greenhouse", token: "peloton", name: "Peloton", category: "Health" },
  { ats: "greenhouse", token: "chime", name: "Chime", category: "Finance" },
  { ats: "greenhouse", token: "affirm", name: "Affirm", category: "Finance" },
  { ats: "greenhouse", token: "robinhood", name: "Robinhood", category: "Finance" },
  { ats: "greenhouse", token: "betterment", name: "Betterment", category: "Finance" },
  { ats: "greenhouse", token: "stripe", name: "Stripe", category: "Finance" },
  { ats: "ashby", token: "ramp", name: "Ramp", category: "Finance" },
  { ats: "greenhouse", token: "toast", name: "Toast", category: "Tech" },
  { ats: "greenhouse", token: "airbnb", name: "Airbnb", category: "Tech" },
  { ats: "greenhouse", token: "pinterest", name: "Pinterest", category: "Tech" },
  { ats: "greenhouse", token: "dropbox", name: "Dropbox", category: "Tech" },
  { ats: "greenhouse", token: "duolingo", name: "Duolingo", category: "Tech" },
  { ats: "greenhouse", token: "cloudflare", name: "Cloudflare", category: "Tech" },
  { ats: "greenhouse", token: "figma", name: "Figma", category: "Tech" },
  { ats: "greenhouse", token: "discord", name: "Discord", category: "Tech" },
  { ats: "greenhouse", token: "squarespace", name: "Squarespace", category: "Tech" },
  { ats: "lever", token: "palantir", name: "Palantir", category: "Tech" },
  { ats: "ashby", token: "notion", name: "Notion", category: "Tech" },
  { ats: "ashby", token: "linear", name: "Linear", category: "Tech" },
  { ats: "ashby", token: "openai", name: "OpenAI", category: "Tech" },
  { ats: "ashby", token: "vanta", name: "Vanta", category: "Tech" },
];
