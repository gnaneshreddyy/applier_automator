export interface ParsedRequest {
  companyName: string;
  roleHint: string | null;
  instructions: string | null;
}

const LEADING_VERB = /^(?:please\s+)?(?:apply|applying)\s+(?:to|at|for)\s+/i;
const TRAILING_ROLE_WORD = /\s+(?:role|position|job)$/i;

/**
 * A fast first guess at what someone meant, so the dashboard has something to show right away.
 * The worker re-reads the original text with Claude and corrects this.
 *
 *   "Stripe"                      -> Stripe
 *   "Stripe - backend intern"     -> Stripe, backend intern
 *   "Stripe, backend intern"      -> Stripe, backend intern
 *   "Stripe for backend intern"   -> Stripe, backend intern
 *   "backend intern at Stripe"    -> Stripe, backend intern
 *   Lines after the first are instructions.
 */
export function parseRequest(text: string): ParsedRequest | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const first = lines[0]?.replace(LEADING_VERB, "").trim();
  if (!first) return null;

  const instructions = lines.slice(1).join("\n").slice(0, 2000) || null;
  const [company, role] = splitCompanyAndRole(first);
  const companyName = tidy(company).slice(0, 120);
  if (!companyName) return null;

  const roleHint = role ? tidy(role).replace(TRAILING_ROLE_WORD, "").slice(0, 160) || null : null;
  return { companyName, roleHint, instructions };
}

function splitCompanyAndRole(line: string): [company: string, role: string | null] {
  // " - ", " | " and ": " need the space, so Rolls-Royce and https:// survive.
  const separated = line.match(/^(.+?)(?:\s+[-–—|]\s+|:\s+|,\s*)(.+)$/);
  if (separated) return [separated[1]!, separated[2]!];

  const roleAtCompany = line.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (roleAtCompany) return [roleAtCompany[2]!, roleAtCompany[1]!];

  const companyForRole = line.match(/^(.+?)\s+(?:for|as)\s+(?:an?\s+|the\s+)?(.+)$/i);
  if (companyForRole) return [companyForRole[1]!, companyForRole[2]!];

  return [line, null];
}

function tidy(value: string) {
  return value.replace(/\s+/g, " ").replace(/[.,;:!?\s]+$/, "").trim();
}

/** Used to notice the same company being sent twice. */
export function companyKey(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/^https?:\/\/(www\.)?/, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}
