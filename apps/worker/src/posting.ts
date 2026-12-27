import { posting, type FormQuestion, type Posting } from "@applier/shared";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Reads a job posting word for word. Claude's page reader summarises, which loses the details a resume should
 * answer, so the common job boards are asked through their public feeds and other pages through the data they
 * publish for search engines. Returns null when neither works.
 */
export async function readPosting(url: string, signal: AbortSignal): Promise<Posting | null> {
  try {
    const found = (await fromBoard(new URL(url), signal)) ?? (await fromPage(url, signal));
    const parsed = posting.safeParse(found && { ...found, url, text: found.text.slice(0, 20_000), questions: found.questions.slice(0, 40) });
    return parsed.success && parsed.data.text.length > 300 ? parsed.data : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

type Found = Omit<Posting, "url">;

async function fromBoard(url: URL, signal: AbortSignal): Promise<Found | null> {
  const [first, second, third] = url.pathname.split("/").filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(url.hostname) && first && second === "jobs" && third) return greenhouse(first, third, signal);
  // Companies that show Greenhouse jobs on their own site usually use their name as the board's name.
  const embedded = url.searchParams.get("gh_jid");
  if (embedded) return greenhouse(url.hostname.replace(/^www\./, "").split(".")[0]!, embedded, signal);
  if (/^jobs\.(eu\.)?lever\.co$/.test(url.hostname) && first && second) {
    const api = url.hostname.includes(".eu.") ? "api.eu.lever.co" : "api.lever.co";
    const j = await json<Lever>(`https://${api}/v0/postings/${enc(first)}/${enc(second)}?mode=json`, signal);
    const lists = (j.lists ?? []).map((list) => `${list.text}\n${toText(list.content)}`);
    return { title: j.text, location: j.categories?.location ?? null, text: [j.descriptionPlain, ...lists, j.additionalPlain].filter(Boolean).join("\n\n"), questions: [] };
  }
  if (url.hostname.endsWith(".keka.com") && third) {
    const j = (await kekaJobs(url.hostname, signal)).find((job) => String(job.id) === third);
    return j ? { title: j.title.trim(), location: kekaPlace(j), text: toText(j.description ?? ""), questions: [] } : null;
  }
  if (url.hostname === "jobs.ashbyhq.com" && first && second) {
    const { jobs } = await json<{ jobs: Ashby[] }>(`https://api.ashbyhq.com/posting-api/job-board/${enc(first)}`, signal);
    const j = jobs.find((job) => job.id === second);
    return j ? { title: j.title, location: j.location ?? null, text: j.descriptionPlain, questions: [] } : null;
  }
  return null;
}

export interface Opening {
  title: string;
  location: string | null;
  url: string;
  /** The start of the posting, when the list is short enough to carry it. */
  text?: string;
}

const MAX_OPENINGS = 300;
/** Shared between all the openings. */
const TEXT_CHARS = 40_000;

/**
 * Every open role, from the job board's public feed. These pages build themselves in the browser, so Claude's page
 * reader often sees nothing on them and settles for a copy on another site. Empty when there is no known board.
 */
export async function listOpenings(careersUrl: string, signal: AbortSignal): Promise<Opening[]> {
  try {
    const found = (await fromFeed(new URL(careersUrl), signal)) ?? (await fromLinkedBoard(careersUrl, signal)) ?? [];
    const each = Math.min(2500, Math.floor(TEXT_CHARS / Math.max(1, found.length)));
    return found.slice(0, MAX_OPENINGS).map(({ text, ...opening }) => (text && each >= 400 ? { ...opening, text: text.slice(0, each) } : opening));
  } catch {
    signal.throwIfAborted();
    return [];
  }
}

/** Null when the address is not on a board with a feed. */
async function fromFeed(url: URL, signal: AbortSignal): Promise<Opening[] | null> {
  const [first] = url.pathname.split("/").filter(Boolean);
  if (url.hostname.endsWith(".keka.com")) {
    const jobs = await kekaJobs(url.hostname, signal);
    return jobs.map((j) => ({ title: j.title.trim(), location: kekaPlace(j), url: `https://${url.hostname}/careers/jobdetails/${j.id}`, text: toText(j.description ?? "") }));
  }
  if (/(^|\.)greenhouse\.io$/.test(url.hostname)) {
    const board = first === "embed" ? url.searchParams.get("for") : first;
    if (!board) return null;
    const { jobs } = await json<{ jobs: (Greenhouse & { absolute_url: string })[] }>(`https://boards-api.greenhouse.io/v1/boards/${enc(board)}/jobs`, signal);
    return jobs.map((j) => ({ title: j.title.trim(), location: j.location?.name ?? null, url: j.absolute_url }));
  }
  if (/^jobs\.(eu\.)?lever\.co$/.test(url.hostname) && first) {
    const api = url.hostname.includes(".eu.") ? "api.eu.lever.co" : "api.lever.co";
    const jobs = await json<(Lever & { hostedUrl: string })[]>(`https://${api}/v0/postings/${enc(first)}?mode=json`, signal);
    return jobs.map((j) => ({ title: j.text.trim(), location: j.categories?.location ?? null, url: j.hostedUrl, text: j.descriptionPlain }));
  }
  if (url.hostname === "jobs.ashbyhq.com" && first) {
    const { jobs } = await json<{ jobs: (Ashby & { jobUrl: string })[] }>(`https://api.ashbyhq.com/posting-api/job-board/${enc(first)}`, signal);
    return jobs.map((j) => ({ title: j.title.trim(), location: j.location ?? null, url: j.jobUrl, text: j.descriptionPlain }));
  }
  return null;
}

const BOARD_LINK = /https:\/\/(?:[\w-]+\.keka\.com\/careers|(?:job-boards|boards)\.(?:eu\.)?greenhouse\.io\/[\w-]+(?:\/job_board\/js)?(?:\?for=[\w-]+)?|jobs\.(?:eu\.)?lever\.co\/[\w-]+|jobs\.ashbyhq\.com\/[\w.%-]+)/;

/** A company's own careers page usually links to its board. */
async function fromLinkedBoard(url: string, signal: AbortSignal) {
  const [link] = BOARD_LINK.exec((await get(url, signal)).replaceAll("\\/", "/")) ?? [];
  return link ? fromFeed(new URL(link), signal) : null;
}

interface Keka {
  id: number;
  title: string;
  description?: string;
  jobLocations?: { name?: string; city?: string }[];
}
const kekaJobs = (host: string, signal: AbortSignal) => json<Keka[]>(`https://${host}/careers/api/jobs/default/active`, signal);
const kekaPlace = (j: Keka) => (j.jobLocations ?? []).map((place) => place.name ?? place.city).filter(Boolean).join(", ") || null;

interface Greenhouse {
  title: string;
  content: string;
  location?: { name?: string };
  questions?: { label: string; required: boolean; fields: { type: string; values?: { label: string }[] }[] }[];
}
interface Lever {
  text: string;
  descriptionPlain?: string;
  additionalPlain?: string;
  categories?: { location?: string };
  lists?: { text: string; content: string }[];
}
interface Ashby {
  id: string;
  title: string;
  location?: string;
  descriptionPlain: string;
}

const enc = encodeURIComponent;
/** Filled in from the profile, so there is nothing to write. */
const BASICS = /^(first|last|full|preferred|legal)?\s*(first |last )?name$|^e-?mail|^phone|resume|^cv$|cover letter|linkedin|github|website|portfolio/i;

async function greenhouse(board: string, id: string, signal: AbortSignal): Promise<Found> {
  const j = await json<Greenhouse>(`https://boards-api.greenhouse.io/v1/boards/${enc(board)}/jobs/${enc(id)}?questions=true`, signal);
  const questions: FormQuestion[] = (j.questions ?? [])
    .filter((q) => !BASICS.test(q.label.trim()) && !q.fields.every((f) => f.type === "input_file" || f.type === "input_hidden"))
    .map((q) => ({
      label: q.label.trim().slice(0, 1000),
      required: q.required,
      options: q.fields.flatMap((f) => f.values ?? []).map((v) => v.label).slice(0, 60),
    }));
  return { title: j.title, location: j.location?.name ?? null, text: toText(decode(j.content)), questions };
}

/** Many careers pages carry the posting as structured data for Google's job search. */
async function fromPage(url: string, signal: AbortSignal): Promise<Found | null> {
  const html = await get(url, signal);
  for (const [, body] of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const data: unknown = tryJson(body!);
    const nodes = [data, (data as { "@graph"?: unknown })?.["@graph"]].flat() as Record<string, unknown>[];
    const job = nodes.find((node) => node?.["@type"] === "JobPosting" && typeof node.description === "string");
    if (!job) continue;
    const place = [job.jobLocation].flat()[0] as { address?: { addressLocality?: string; addressCountry?: string } } | undefined;
    const location = [place?.address?.addressLocality, place?.address?.addressCountry].filter((v) => typeof v === "string").join(", ");
    return { title: String(job.title ?? "Role"), location: location || null, text: toText(decode(job.description as string)), questions: [] };
  }
  return null;
}

const tryJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "–", mdash: "—", bull: "•", hellip: "…" };
const decode = (text: string) =>
  text.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
  });

export const toText = (html: string) =>
  decode(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<(br|\/p|\/div|\/h\d|\/li|\/ul|\/ol|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// --- Fetching --------------------------------------------------------------

const json = async <T>(url: string, signal: AbortSignal) => JSON.parse(await get(url, signal, 12)) as T;

const inside = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8], ["169.254.0.0", 16], ["100.64.0.0", 10], ["0.0.0.0", 8]] as const) inside.addSubnet(net, bits);
for (const [net, bits] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) inside.addSubnet(net, bits, "ipv6");

/** The address came from a web search, so it must not be able to point at this laptop or the home network. */
export async function isPublic(url: URL) {
  if (url.protocol !== "https:" || isIP(url.hostname.replace(/[[\]]/g, "")) || !url.hostname.includes(".")) return false;
  const addresses = await lookup(url.hostname, { all: true });
  return addresses.length > 0 && addresses.every(({ address, family }) => !inside.check(address, family === 6 ? "ipv6" : "ipv4"));
}

async function get(address: string, signal: AbortSignal, maxMb = 3) {
  let url = new URL(address);
  for (let hop = 0; hop < 5; hop++) {
    if (!(await isPublic(url))) throw new Error("Not a public address");
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      chunks.push(chunk);
      if ((size += chunk.length) > maxMb * 1024 * 1024) throw new Error("Too large");
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("Too many redirects");
}
