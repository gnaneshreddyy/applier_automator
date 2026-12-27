import { mentions, roles, suggestRoles, type LevelId, type RoleId } from "@applier/shared";
import type { Line, PdfText } from "./read-pdf.ts";

/** What a resume can tell us. Everything is copied from it, never written: nothing here can invent a fact. */
export interface ResumeDetails {
  fullName?: string;
  contactEmail?: string;
  phone?: string;
  location?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  xUrl?: string;
  websiteUrl?: string;
  about?: string;
  education?: string;
  skills?: string;
  roles?: RoleId[];
  levels?: LevelId[];
}

type Kind = "summary" | "experience" | "projects" | "education" | "skills" | "extra" | "contact" | "ignore";

const HEADINGS: [Kind, RegExp][] = [
  ["summary", /^(professional |career |personal )?(summary|profile|objective|about( me)?)( summary)?$/],
  ["experience", /^((professional|work|industry|relevant|internship|research|teaching) )?(experience|employment|work history|internships?)( history)?$/],
  ["projects", /^((personal|academic|key|selected|side|technical|notable|major) )?projects?( work| experience)?$/],
  ["education", /^(education(al)?|academics?)( background| qualifications?| details| history)?$/],
  ["skills", /^((technical|core|key|top|relevant|professional) )?(skills?|competenc(y|ies)|technologies|tech stack|expertise|tools)( (summary|set|and|&) ?(tools|technologies|interests|expertise|frameworks|abilities)?)?$/],
  ["extra", /^(achievements?|awards?|honou?rs?|accomplishments|certifications?|certificates|licenses|publications?|open source|leadership|extra ?curriculars?|extra ?curricular activities|activities|volunteer(ing)?|volunteer experience|positions? of responsibility|competitive programming|hackathons?|research)( (and|&) [a-z ]+)?( contributions?)?$/],
  ["contact", /^contact( me| info(rmation)?| details)?$/],
  ["ignore", /^(references?|hobbies|interests|languages( known)?|declaration|personal (details|information)|(relevant )?coursework)$/],
];

const SPACED_HEADINGS = HEADINGS.map(([kind, pattern]) => [kind, new RegExp(pattern.source.replace(/ /g, " ?"))] as const);
const SPACED_TITLE: Record<Kind, string> = {
  summary: "Summary",
  experience: "Experience",
  projects: "Projects",
  education: "Education",
  skills: "Skills",
  extra: "Achievements",
  contact: "Contact",
  ignore: "Other",
};
const EXTRA_TITLE = /^[a-z]/;

interface Section {
  kind: Kind;
  title: string;
  lines: Line[];
}

/** The resume line by line, without its contact details, so writing can be checked against exactly what it says. */
export function resumeFacts({ lines, links }: PdfText) {
  const { sections } = splitSections(lines);
  const facts = sections
    .filter((s) => s.kind !== "contact" && !/^(declaration|references?)$/i.test(s.title))
    .flatMap((s) => blockText([s]).split("\n").filter(Boolean).map((text) => ({ section: s.title, text })));
  const isPersonal = (url: string) => !/^https?:/i.test(url) || /linkedin\.com|(^|\/\/)(www\.)?(x|twitter)\.com/i.test(url);
  return { facts, links: [...new Set(links.map((l) => l.url).filter((url) => !isPersonal(url)))] };
}

export function extractDetails({ lines, links }: PdfText): ResumeDetails {
  if (!lines.length) return {};
  const { header, sections } = splitSections(lines);
  // In a sidebar layout the contact details sit under a heading of their own.
  const contact = [...header, ...sections.filter((s) => s.kind === "contact").flatMap((s) => s.lines)];
  const of = (kind: Kind) => sections.filter((s) => s.kind === kind);

  const education = blockText(of("education"));
  const skills = onOneLine(blockText(of("skills"), { keepBullets: false })) || skillsFoundIn(lines);
  const about = [...of("summary"), ...of("experience"), ...of("projects"), ...of("extra")]
    .map((s) => ({ title: s.title, body: blockText([s]) }))
    .filter((s) => s.body)
    .map((s) => `${s.title}\n${s.body}`)
    .join("\n\n");

  const details: ResumeDetails = {
    fullName: findName(lines),
    contactEmail: findEmail(lines, links),
    phone: findPhone(contact, lines),
    location: findLocation(contact),
    ...findProfiles(lines, links),
    about: about,
    education: education,
    skills: skills,
    roles: suggestRoles(`${skills}\n${about}`),
    levels: guessLevels(education),
  };
  return Object.fromEntries(Object.entries(details).filter(([, value]) => value && value.length > 0));
}

// --- Sections --------------------------------------------------------------

function headingOf(line: Line): { kind: Kind; title: string } | null {
  const text = line.text.trim();
  if (text.length > 48 || /[.;,|]$/.test(text)) return null;
  const plain = text
    .toLowerCase()
    .replace(/[^a-z& ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // "E D U C AT I O N" is a common way to style a heading, and the breaks between its words are lost in it.
  if (/^(\p{Lu}{1,3} +){3,}\p{Lu}{1,3}$/u.test(text)) {
    const spaced = SPACED_HEADINGS.find(([, pattern]) => pattern.test(plain.replace(/ /g, "")))?.[0];
    return spaced ? { kind: spaced, title: SPACED_TITLE[spaced] } : null;
  }
  const kind = HEADINGS.find(([, pattern]) => pattern.test(plain))?.[0];
  if (!kind || !EXTRA_TITLE.test(plain)) return null;
  // "Skills: Java, Python" is content, and so is a sentence that merely contains the word.
  if (/:\s*\S/.test(text)) return null;
  return { kind, title: plain.charAt(0).toUpperCase() + plain.slice(1) };
}

function splitSections(lines: Line[]) {
  const header: Line[] = [];
  const sections: Section[] = [];
  let current = header;
  let before: Line | undefined;
  for (const line of lines) {
    const heading = headingOf(line);
    // The top of the next column has nothing to do with where the one beside it ended. It is often the name.
    if (line.page === 1 && before?.page === 1 && before.column !== line.column) current = header;
    if (heading) {
      sections.push({ ...heading, lines: [] });
      current = sections.at(-1)!.lines;
    } else current.push(line);
    before = line;
  }
  return { header, sections };
}

const BULLET = /^\s*[•●▪◦‣∙·⁃◆■○\uf0b7\uf0a7*–-]\s*/;

/** True when the line above was full, so this one carries it on: its first word would not have fitted there. */
function isWrapped(above: Line, line: Line, right: number) {
  if (above.page !== line.page || above.column !== line.column || Math.abs(above.x - line.x) > 3) return false;
  // Short lines are items in a list, however narrow the column.
  if (above.text.trim().length < 35) return false;
  // A place or date on the right margin also ends there, and "Tools: Docker" starts a new list.
  if (/ {2}/.test(above.text) || /^[A-Z][\w &/-]{1,30}:\s/.test(line.text)) return false;
  const firstWord = line.text.trim().split(/\s/)[0]!.length * line.size * 0.5;
  return above.end > line.x + (right - line.x) * 0.8 && above.end + firstWord > right - line.size * 0.5;
}

/** Rejoins sentences the page broke across lines, and keeps one bullet per line. */
function blockText(sections: Section[], { keepBullets = true } = {}) {
  const out: string[] = [];
  for (const { lines } of sections) {
    let bulletX: number | null = null;
    let before: Line | undefined;
    const hasMarks = lines.some((line) => BULLET.test(line.text));
    for (const line of lines) {
      const beside = lines.filter((l) => l.page === line.page && l.column === line.column);
      const wraps = before !== undefined && isWrapped(before, line, Math.max(...beside.map((l) => l.end)));
      before = line;
      // Some programs draw their bullets as shapes, which leaves only the indent to go by.
      const isIndented = !hasMarks && line.x > Math.min(...beside.map((l) => l.x)) + 6;
      const isBullet = isIndented ? !wraps : BULLET.test(line.text) && line.text.replace(BULLET, "").trim().length > 0;
      const text = line.text.replace(BULLET, "").trim();
      if (!text || isPageNumber(text)) continue;
      const previous = out.at(-1);
      const continues =
        previous !== undefined &&
        !isBullet &&
        // Wrapped bullet text is indented past the bullet itself.
        (wraps ||
          (hasMarks && bulletX !== null && line.x > bulletX + 3) ||
          // Outside bullets, a line that starts in lower case carries on from the one before.
          (/^[a-z(]/.test(text) && !/[.:;!?]$/.test(previous)));
      if (continues) {
        out[out.length - 1] = /[a-z]-$/.test(previous!) ? previous!.slice(0, -1) + text : `${previous} ${text}`;
      } else {
        out.push(isBullet && keepBullets ? `- ${text}` : text);
        bulletX = isBullet ? line.x : null;
      }
    }
  }
  return out.join("\n");
}

/** Sidebars list one skill per line, which reads better as a list with commas. */
function onOneLine(text: string) {
  const items = text.split("\n");
  return items.length > 2 && items.every((item) => item.length <= 30 && !/[:,]/.test(item)) ? items.join(", ") : text;
}

const isPageNumber = (text: string) => /^(page )?\d+( of \d+| \/ \d+)?$/i.test(text);

// --- Contact details -------------------------------------------------------

const NOT_A_NAME = /[@\d|/:]|\b(resume|curriculum|vitae|cv|engineer|developer|student|university|college|institute|intern)\b/i;

function findName(lines: Line[]) {
  // Contact details are often set on the right of the same line as the name.
  const top = lines
    .filter((line) => line.page === 1 && line.depth < 0.35 && !headingOf(line))
    .map((line) => ({ ...line, text: line.text.trim().split(/ {2,}/)[0]! }));
  const looksRight = (line: { text: string }) => {
    const words = line.text.trim().split(/\s+/);
    return words.length >= 1 && words.length <= 5 && line.text.trim().length >= 3 && !NOT_A_NAME.test(line.text) && /^[\p{L}\p{M}.' -]+$/u.test(line.text.trim());
  };
  const best = top.filter(looksRight).sort((a, b) => b.size - a.size || a.depth - b.depth)[0];
  if (!best) return undefined;
  const name = best.text.trim().replace(/\s+/g, " ");
  // Capitals are styling here, not how the person writes their name.
  return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s'.-])\p{L}/gu, (c) => c.toUpperCase()) : name;
}

function findEmail(lines: Line[], links: PdfText["links"]) {
  const linked = links.map((l) => l.url.match(/^mailto:([^?]+)/i)?.[1]).find(Boolean);
  const written = lines.map((l) => l.text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0]).find(Boolean);
  return (written ?? linked)?.toLowerCase();
}

function findPhone(contact: Line[], all: Line[]) {
  for (const line of [...contact, ...all.filter((l) => l.page === 1 && l.depth < 0.3)]) {
    for (const [match] of line.text.matchAll(/(?:\+|\(|\b)\d[\d\s().-]{7,18}\d\b/g)) {
      const digits = match.replace(/\D/g, "");
      const isYears = /^(19|20)\d{2}\s*[-–.]\s*(19|20)?\d{2}/.test(match.trim());
      if (digits.length >= 10 && digits.length <= 14 && !isYears) return match.trim().replace(/\s+/g, " ");
    }
  }
  return undefined;
}

function findLocation(contact: Line[]) {
  for (const line of contact) {
    for (const part of line.text.split(/[|•·⋄◦]|\s{2,}|\s[-–]\s/)) {
      const text = part.trim();
      if (text.length > 60 || /[@\d/:]|www\./.test(text)) continue;
      if (/^\p{Lu}[\p{L}. ]+,\s*\p{Lu}[\p{L}. ]+(,\s*\p{Lu}[\p{L}. ]+)?$/u.test(text) && !/university|college|institute|school|engineer/i.test(text)) return text;
    }
  }
  return undefined;
}

const KNOWN_HOSTS = /(^|\.)(linkedin|github|x|twitter|leetcode|codeforces|codechef|hackerrank|geeksforgeeks|kaggle|medium|google|gmail|youtube|instagram|facebook|npmjs|credly|coursera|udemy)\.(com|org|net|co)$/;

function findProfiles(lines: Line[], links: PdfText["links"]) {
  const written = lines.flatMap((line) =>
    [...line.text.matchAll(/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s|,;)]*)?/gi)]
      .filter((m) => line.text[m.index - 1] !== "@")
      .map((m) => ({ url: m[0], page: line.page, depth: line.depth })),
  );
  const all = [...links.filter((l) => /^https?:/i.test(l.url)), ...written].flatMap((link) => {
    const url = toUrl(link.url);
    return url ? [{ ...link, url, host: url.hostname.replace(/^www\./, ""), path: url.pathname.split("/").filter(Boolean) }] : [];
  });

  const linkedin = all.find((l) => l.host.endsWith("linkedin.com") && l.path[0] === "in" && l.path[1]);
  const x = all.find((l) => (l.host === "x.com" || l.host === "twitter.com") && l.path[0]);
  // A profile link has only a username. Failing that, project links still show whose they are.
  const github = all.filter((l) => l.host === "github.com" && l.path[0]).sort((a, b) => a.path.length - b.path.length)[0];
  const website = all.find((l) => l.page === 1 && l.depth < 0.25 && !KNOWN_HOSTS.test(l.host) && l.path.length <= 1 && isSite(l, links));
  return {
    linkedinUrl: linkedin && `https://www.linkedin.com/in/${linkedin.path[1]}`,
    githubUrl: github && `https://github.com/${github.path[0]}`,
    xUrl: x && `https://x.com/${x.path[0]}`,
    websiteUrl: website && website.url.href.replace(/\/$/, ""),
  };
}

/** Plain text such as "Node.js" or "B.Tech" looks like an address, so unlinked text needs a familiar ending. */
const isSite = (candidate: { url: URL; host: string }, links: PdfText["links"]) =>
  links.some((l) => toUrl(l.url)?.hostname === candidate.url.hostname) ||
  (/^[a-z0-9-]{3,}(\.[a-z0-9-]+)*\.(dev|com|me|in|io|app|site|tech|xyz|org|net|co)$/.test(candidate.host) && !/^(asp\.net|ado\.net|socket\.io|draw\.io)$/.test(candidate.host));

function toUrl(value: string) {
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
}

// --- Inference -------------------------------------------------------------

/** For resumes with no skills section: known technologies that appear anywhere in it. */
function skillsFoundIn(lines: Line[]) {
  const text = lines.map((line) => line.text).join("\n");
  const known = [...new Set<string>(roles.flatMap((role) => [...role.signals]))].filter((term) => term.length > 2);
  const found = known.filter((term) => mentions(text, term));
  // Keep "spring boot" over "spring", and the way the person wrote it.
  return found
    .filter((term) => !found.some((other) => other !== term && mentions(other, term)))
    .map((term) => text.match(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"))![0])
    .join(", ");
}

/** Still studying means internships. In the last year, first jobs too. */
function guessLevels(education: string, now = new Date()): LevelId[] {
  const years = [...education.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
  const short = [...education.matchAll(/\b20\d{2}\s*[-–]\s*(\d{2})\b/g)].map((m) => 2000 + Number(m[1]));
  const last = Math.max(...years, ...short, 0);
  const left = last - now.getFullYear();
  if (!last || left < 0 || left > 6) return [];
  return left <= 1 ? ["internship", "new-grad"] : ["internship"];
}

