import type { Db } from "../db/client.ts";
import { extractDetails, resumeFacts } from "../resume/extract.ts";
import { readPdf } from "../resume/read-pdf.ts";
import { getProfile, getResumeFile } from "./profile.ts";

/** The resume line by line, then anything in the profile that it does not already say. */
export async function factsAbout(db: Db, userId: string) {
  const [file, p] = await Promise.all([getResumeFile(db, userId), getProfile(db, userId)]);
  let found: ReturnType<typeof resumeFacts> = { facts: [], links: [] };
  let fromResume: ReturnType<typeof extractDetails> = {};
  if (file) {
    try {
      const pdf = await readPdf(file.bytes);
      found = resumeFacts(pdf);
      fromResume = extractDetails(pdf);
    } catch (error) {
      console.error("Resume could not be read:", (error as Error).message);
    }
  }
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const known = plain([...found.facts.map((f) => f.text), ...Object.values(fromResume).flat()].join(" "));
  const typed = (["education", "about", "skills"] as const).flatMap((field) =>
    (p[field] ?? "")
      .split("\n")
      .map((text) => text.trim())
      .filter((text) => text && !known.includes(plain(text)) && !/^(experience|projects?|skills|education|achievements|summary)$/i.test(text))
      .map((text) => ({ section: field === "about" ? "Told by them" : field === "skills" ? "Skills" : "Education", text })),
  );
  return { facts: [...found.facts, ...typed].map((f, index) => ({ id: `f${index + 1}`, ...f })), links: found.links };
}
