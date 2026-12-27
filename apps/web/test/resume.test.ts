import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/server/db/client.ts";
import { extractDetails, resumeFacts } from "../src/server/resume/extract.ts";
import { fillProfileFromResume } from "../src/server/resume/fill-profile.ts";
import { readPdf } from "../src/server/resume/read-pdf.ts";
import { getProfile, saveProfile, saveResume } from "../src/server/services/profile.ts";
import { addUser, testDb } from "./helpers.ts";

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.pdf`, import.meta.url))));
const read = async (name: string) => extractDetails(await readPdf(fixture(name)));

describe("the resume line by line", () => {
  const facts = async (name: string) => resumeFacts(await readPdf(fixture(name))).facts.map((f) => `${f.section}: ${f.text}`);

  it("keeps dates beside their job, and finds bullets that were drawn as shapes", async () => {
    const lines = await facts("dates-on-the-right");
    expect(lines).toContain("Experience: Backend Developer Intern  May 2026 – Aug 2026");
    expect(lines).toContain("Experience: - Added integration tests with Testcontainers, raising coverage from 48% to 81%.");
    expect(lines).toHaveLength(10);
  });
  it("reads letter-spaced headings and a sidebar on the right", async () => {
    expect(await read("spaced-headings-sidebar")).toMatchObject({
      fullName: "Rahul K. Menon",
      location: "Kochi, Kerala",
      skills: "React, Node.js, MongoDB, TypeScript, Docker",
      education: "B.Tech, IT\nModel Engineering College\n2024 – 2028",
    });
  });
  it("reads a marks table, and a name with contact details beside it", async () => {
    const details = await read("marks-table");
    expect(details).toMatchObject({ fullName: "Sneha Patil", phone: "9876501234" });
    expect(details.education).toContain("COEP Technological University  2027  8.9");
    expect(details.websiteUrl).toBeUndefined();
  });
  it("does not file the name under the sidebar's last heading", async () => {
    expect((await facts("mern-sidebar")).join("\n")).not.toContain("Arjun Verma");
  });
});

describe("reading a resume", () => {
  it("reads one column, with dates on the right and links behind words", async () => {
    expect(await read("java-single-column")).toMatchObject({
      fullName: "Rohan Verma",
      contactEmail: "rohan.verma@example.com",
      phone: "+91 98765 43210",
      location: "Hyderabad, India",
      linkedinUrl: "https://www.linkedin.com/in/rohan-verma-12ab",
      githubUrl: "https://github.com/rohanv",
      websiteUrl: "https://rohanverma.dev",
      education: "Example Institute of Technology  Aug 2023 - May 2027\nB.Tech in Computer Science, CGPA 8.7  Hyderabad",
      roles: ["backend"],
    });
  });

  it("joins a bullet that wraps, and leaves its wording alone", async () => {
    const { about } = await read("java-single-column");
    expect(about).toContain(
      "\n- Built an idempotent payments consumer in Java and Kafka that processed 40,000 events a day, and cut duplicate postings from 1.2% to zero by adding an outbox table and a replay tool.\n",
    );
  });

  it("keeps a sidebar apart from the main column", async () => {
    const details = await read("mern-sidebar");
    expect(details).toMatchObject({ fullName: "Arjun Verma", contactEmail: "arjun.v@example.com", location: "Warangal, India" });
    expect(details.skills).toBe("React.js, Node.js, Express.js, MongoDB, JavaScript, TypeScript, Redux, Tailwind CSS");
    expect(details.about).not.toContain("arjun.v@example.com");
    expect(details.roles!.slice(0, 2)).toEqual(["fullstack", "frontend"]);
    // "Node.js" is not a website, and neither is a language section a skill.
    expect(details.websiteUrl).toBeUndefined();
    expect(details.skills).not.toContain("Telugu");
  });
});

describe("filling a profile from it", () => {
  let db: Db;
  beforeAll(async () => {
    db = await testDb();
  });

  it("fills what is empty and keeps what the person typed", async () => {
    const userId = await addUser(db);
    await saveProfile(db, userId, { fullName: "Rohan V.", roles: ["ml"] });
    await saveResume(db, userId, "cv.pdf", fixture("java-single-column"));
    const result = await fillProfileFromResume(db, userId, { replace: false });
    expect(result.readable).toBe(true);
    expect(result.filled).toContain("skills");
    expect(result.filled).not.toContain("fullName");
    expect(await getProfile(db, userId)).toMatchObject({ fullName: "Rohan V.", roles: ["ml"], phone: "+91 98765 43210" });
  });

  it("replaces answers only when asked, and never blanks one the resume lacks", async () => {
    const userId = await addUser(db);
    await saveProfile(db, userId, { fullName: "Old Name", xUrl: "https://x.com/rohan" });
    await saveResume(db, userId, "cv.pdf", fixture("java-single-column"));
    await fillProfileFromResume(db, userId, { replace: true });
    expect(await getProfile(db, userId)).toMatchObject({ fullName: "Rohan Verma", xUrl: "https://x.com/rohan" });
  });

  it.each([
    ["a scan", () => fixture("scan")],
    ["a damaged file", () => new TextEncoder().encode("%PDF-1.4 nonsense")],
  ])("says so when it is %s", async (_, bytes) => {
    const userId = await addUser(db);
    await saveResume(db, userId, "cv.pdf", bytes());
    expect(await fillProfileFromResume(db, userId, { replace: false })).toEqual({ readable: false, filled: [] });
  });
});
