import { describe, expect, it } from "vitest";
import { z } from "zod";
import { checkText, fitTo, guardResume, likelyEmail, machineTells, research, resumeChanges, schemaForModel, unsupportedNumbers, unsupportedTerms, type Fact } from "../src/index.ts";

const facts: Fact[] = [
  { id: "f1", section: "Experience", text: "Backend Intern, Ledgerly  Jun 2026 - Aug 2026" },
  { id: "f2", section: "Experience", text: "- Built a payments consumer in Java and Kafka that processed 40,000 events a day." },
  { id: "f3", section: "Experience", text: "- Moved a nightly job to Spring Batch, from 52 to 9 minutes." },
  { id: "f4", section: "Skills", text: "Languages: Java, Python, SQL" },
];
const entry = { title: "Backend Intern", subtitle: "Ledgerly", dates: "Jun 2026 - Aug 2026", place: null, link: null, bullets: [] };
const resume = (bullets: { text: string; from: string[] }[], more = {}) => ({
  sections: [{ title: "Experience", entries: [{ ...entry, ...more, bullets }], lines: [] }],
});

describe("invented facts", () => {
  it("compares numbers by value", () => {
    expect(unsupportedNumbers("40000 events, 9 minutes, 20-minute call", "40,000 events in 9 minutes")).toEqual([]);
    expect(unsupportedNumbers("Cut costs by 35%", "Cut costs")).toEqual(["35%"]);
  });
  it("spots a technology the person never claimed, whatever its spelling", () => {
    expect(unsupportedTerms("Java, Kubernetes and React.js", "Java, React")).toEqual(["kubernetes"]);
    expect(unsupportedTerms("Built it with Temporal", "Java", ["Temporal"])).toEqual(["temporal"]);
  });
  it("keeps an honest rewording and undoes an inflated one", () => {
    const honest = { text: "Built a Kafka consumer in Java handling 40,000 events a day.", from: ["f2"] };
    const inflated = { text: "Moved a nightly job to Kubernetes, 90% faster.", from: ["f3"] };
    const checked = guardResume(resume([honest, inflated, { text: "Led a team.", from: ["nope"] }]), facts, []);
    expect(checked.resume.sections[0]!.entries[0]!.bullets.map((b) => b.text)).toEqual([honest.text, "Moved a nightly job to Spring Batch, from 52 to 9 minutes."]);
    expect(checked.flags).toHaveLength(1);
  });
  it("does not allow a better job title, unknown links or unknown skills", () => {
    expect(guardResume(resume([], { title: "Senior Backend Engineer" }), facts, []).resume.sections).toEqual([]);
    expect(guardResume(resume([], { link: "https://evil.test/x" }), facts, []).resume.sections[0]!.entries[0]!.link).toBeNull();
    const skills = { sections: [{ title: "Skills", entries: [], lines: [{ label: "Languages", text: "Java, Rust, SQL", from: ["f4"] }] }] };
    expect(guardResume(skills, facts, []).resume.sections[0]!.lines[0]!.text).toBe("Java, SQL");
  });
  it("shows what was reworded and what was left out", () => {
    const changes = resumeChanges(resume([{ text: "Ran a Kafka consumer in Java.", from: ["f2"] }]), facts);
    expect(changes.reworded[0]!.before).toContain("40,000 events");
    expect(changes.leftOut).toEqual(["Moved a nightly job to Spring Batch, from 52 to 9 minutes."]);
  });
});

describe("drafts", () => {
  it("catches stock phrases, dashes and blanks", () => {
    expect(machineTells("Hi [Name], I hope this email finds you well. I'm passionate about payments — truly.")).toHaveLength(4);
    expect(machineTells("Hi Sam, your post on retries fixed a bug for me. Is your team taking interns this summer?")).toEqual([]);
  });
  it("holds a LinkedIn note to 200 characters", () => {
    expect(checkText("linkedin_note", "a".repeat(201), { person: "", background: "" })[0]).toContain("201 characters");
  });
});

describe("likely addresses", () => {
  it.each([["Sam Lee", "first.last", "sam.lee@x.dev"], ["José Núñez", "flast", "jnunez@x.dev"], ["Cher", "first", null]] as const)("%s", (name, pattern, expected) =>
    expect(likelyEmail(name, pattern, "x.dev")).toBe(expected),
  );
});

describe("repairing an answer", () => {
  const good = { overview: "Payments.", snapshot: null, hiring: null, recent: [], stack: [], roles: [], people: [], emailFormat: null, angles: [], concerns: [] };
  it("trims what is long and drops what is broken, instead of losing everything", () => {
    const fixed = fitTo(research, {
      ...good,
      overview: "A sentence here. ".repeat(300),
      angles: ["x".repeat(900), "", ...Array(12).fill("ok")],
      stack: [{ name: "Ruby", source: "https://a.dev" }, { name: "Go", source: "I just know" }],
    })!;
    expect(fixed.overview.length).toBeLessThanOrEqual(2500);
    expect(fixed.overview.endsWith(".")).toBe(true);
    expect(fixed.angles).toHaveLength(8);
    expect(fixed.stack).toEqual([{ name: "Ruby", source: "https://a.dev" }]);
  });
  it("keeps items whose optional parts are empty, and fills in optional parts left out", () => {
    const item = z.object({ a: z.string(), x: z.string().nullable(), pick: z.enum(["p", "q"]).nullable(), list: z.array(z.string()).nullable() });
    const schema = z.object({ m: z.array(item) });
    expect(fitTo(schema, { m: [{ a: "1", x: null, pick: "p", list: null }, { a: "2" }, { x: "no a" }] })).toEqual({
      m: [{ a: "1", x: null, pick: "p", list: null }, { a: "2", x: null, pick: null, list: null }],
    });
    const role = { title: "Intern", location: null, url: "https://a.dev/1", fit: "strong", why: "x", gaps: null };
    expect(fitTo(research, { ...good, roles: [role, { ...role, url: "nope" }] })!.roles).toEqual([role]);
  });
  it("still refuses an answer with nothing in it", () => expect(fitTo(research, { nope: 1 })).toBeNull());
  it("does not send size limits to the model", () => expect(JSON.stringify(schemaForModel(research))).not.toMatch(/maxLength|maxItems/));
});
