import { applicationDraft, fitTo, guardResume, type ApplicationResult, type JobReport, type WriteApplicationPayload } from "@applier/shared";
import type { Claude } from "../claude.ts";
import { readPosting } from "../posting.ts";
import { everythingAbout, polish, VOICE, type Piece } from "./polish.ts";
import type { RunOptions } from "./run-options.ts";

const INSTRUCTIONS = `
You are preparing one person's application for one role. They are taking a single careful shot at this company, so
the work has to be better than what they would write in a hurry, and every word has to be true.

The input is JSON: "role" and "posting" (the job, word for word; null if it could not be read, in which case open
role.url yourself), "research" about the company, "person", and "facts": every line of their real resume, each
with an id. "resumeLinks" are the links in it.

resume: their resume, reshaped for this role.
- Choose and order what this team would care about most. Put the most relevant project or job entry and the most
  relevant bullet first within each section. Leave out what does not help, but keep every job.
- Reword bullets so the part that matters for this role comes first, using the posting's own terms where the fact
  already means the same thing. Start with what they did, then how, then the result. One or two lines each.
- "from" lists the ids of the facts a line is built on. A line may only say what those facts say. Never add a
  technology, number, title or result, even an obvious one. If nothing needs changing, keep their words.
- Entry titles, employers, dates and places are copied exactly. "title" is the role or project, "subtitle" the
  employer or college. "link" is one of "resumeLinks" or null.
- Skills go in "lines" with a "label" per group, only skills they have, the most relevant first.
- It must fit one page: about 420 to 520 words. Usual sections: Education, Experience, Projects, Skills, and
  Achievements when they have any. Someone still studying leads with Education.

requirements: what the posting really asks for, up to 14, most important first, with an honest "have" and, in
"because", the evidence or what is missing. This is for the person, so do not flatter them.

coverNote: 120 to 200 words for a cover letter box. Open with something specific to this company and this work,
then the one or two things they did that bear on it most, then stop. No recap of the resume.

answers: every question in posting.questions, in order, with "onForm" true. If "options" are given, answer with one
of them exactly. Then up to 4 more this company is likely to ask, with "onForm" false. Reuse "savedAnswers" where
the question is the same. Set "answer" to null whenever only the person can know: visa needs, pay, relatives at the
company, demographics, notice period, consent, anything not in the input. Never guess these.

${VOICE}
`.trim();

export async function writeApplication(claude: Claude, payload: WriteApplicationPayload, options: RunOptions): Promise<JobReport> {
  options.onActivity("Reading the job posting word for word");
  const posting = await readPosting(payload.role.url, options.signal);
  options.onActivity("Tailoring your resume and answers");
  const { resumeLinks, facts, person } = payload;
  const raw = await claude.askRaw({
    instructions: INSTRUCTIONS,
    input: { ...payload, posting },
    schema: applicationDraft,
    tools: posting ? [] : ["WebFetch", "WebSearch"],
    timeoutMs: 20 * 60_000,
    ...options,
  });
  const draft = fitTo(applicationDraft, raw);
  if (!draft) return { status: "failed", error: "The application came back incomplete", retryable: true };

  const { resume, flags } = guardResume(draft.resume, facts, resumeLinks);
  if (!resume.sections.length) return { status: "failed", error: "The tailored resume didn't match your real one", retryable: true };

  const about = everythingAbout(person, facts);
  const check = { person: about, background: [posting?.text, JSON.stringify(payload.research), JSON.stringify(payload.role), JSON.stringify(person.savedAnswers)].join("\n") };
  // Short factual answers and picked options are not prose, so there is no style to check.
  const written = draft.answers.map((a, index) => ({ id: `answer-${index}`, kind: "answer" as const, text: a.answer ?? "" })).filter((p) => p.text.length > 80);
  const pieces: Piece[] = [{ id: "cover", kind: "cover_note", text: draft.coverNote }, ...written];
  const polished = await polish(claude, pieces, check, voiceOf(person), options);

  const isPiece = new Set(pieces.map((p) => p.id));
  const result: ApplicationResult = {
    ...draft,
    resume,
    posting,
    coverNote: polished.textOf("cover"),
    answers: draft.answers.map((a, index) => (isPiece.has(`answer-${index}`) ? { ...a, answer: polished.textOf(`answer-${index}`) } : a)),
    flags: [
      ...flags,
      ...polished.problemsOf("cover").map((problem) => `The cover note ${problem}.`),
      ...draft.answers.flatMap((a, index) => polished.problemsOf(`answer-${index}`).map((problem) => `Your answer to "${a.question.slice(0, 80)}" ${problem}.`)),
    ]
      .map((flag) => flag.slice(0, 400))
      .slice(0, 30),
  };
  return { status: "done", result };
}

export const voiceOf = (person: WriteApplicationPayload["person"]) => [...person.ownEdits, person.writingSamples].filter((text): text is string => Boolean(text));
