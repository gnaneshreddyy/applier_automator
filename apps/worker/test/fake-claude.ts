/** Stands in for the `claude` program. FAKE_MODE picks how it behaves. */
import { readFileSync, writeFileSync } from "node:fs";

const mode = process.env.FAKE_MODE ?? "found";
const args = process.argv.slice(2);
const tool = (name: string, input: object) =>
  console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t", name, input }] } }));
const answer = (structured_output: unknown) =>
  (tool("StructuredOutput", {}), console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output })));
const error = (result: string) => console.log(JSON.stringify({ type: "result", subtype: "success", is_error: true, result }));

if (args[0] === "auth") {
  console.log(JSON.stringify({ loggedIn: mode !== "signed_out", authMethod: "claude.ai" }));
} else {
  const stdin = readFileSync(0, "utf8");
  if (process.env.FAKE_RECORD) {
    writeFileSync(process.env.FAKE_RECORD, JSON.stringify({ args, stdin, env: process.env }));
  }
  const task = args[1] ?? "";
  const isResearch = task.includes("quick company research");
  console.log(JSON.stringify({ type: "system", subtype: "init", tools: [] }));
  if (isResearch) {
    tool("WebSearch", { query: "stripe engineering blog" });
    tool("WebFetch", { url: "https://www.stripe.com/jobs" });
  }
  if (mode === "stuck" && task.includes("doing quick")) {
    console.log(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "Backend Intern, Bengaluru" }] } }));
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
  if (mode === "slow") await new Promise((resolve) => setTimeout(resolve, 900));
  if (mode === "limit") error("You've hit your session limit. Resets at 9pm");
  else if (mode === "login") error("Not logged in. Please run /login");
  else if (mode === "garbage") console.log("not json");
  else if (mode === "hang") setTimeout(() => {}, 60_000);
  else if (mode === "no_answer") console.log(JSON.stringify({ type: "result", subtype: "error_max_structured_output_retries", is_error: true, errors: ["No valid output"] }));
  else if (task.includes("preparing one person's application")) {
    const { facts } = JSON.parse(stdin) as { facts: { id: string; text: string }[] };
    const bullet = facts.find((f) => f.text.startsWith("- "))!;
    answer({
      requirements: [{ need: "Java", have: "yes", because: "Used at Ledgerly" }, { need: "Kubernetes", have: "no", because: null }],
      resume: {
        sections: [
          {
            title: "Experience",
            entries: [{ title: "Backend Intern", subtitle: "Ledgerly", dates: null, place: null, link: null, bullets: [{ text: "Ran it all on Kubernetes, 99% faster.", from: [bullet.id] }] }],
            lines: [],
          },
        ],
      },
      coverNote: "I hope this email finds you well. I built a payments consumer.",
      answers: [{ question: "Will you need a visa?", answer: null, onForm: true }],
    });
  } else if (task.includes("drafting messages")) {
    const { contacts } = JSON.parse(stdin) as { contacts: { id: string; name: string }[] };
    answer({
      messages: contacts.map((c) => ({
        contactId: c.id,
        emailSubject: "Your retries post",
        email: `Hi ${c.name}, your post on retries helped me. Is your team taking interns?`,
        followUp: "I wrote up the outbox part since, in case it is useful.",
        linkedinNote: "x".repeat(230),
        linkedinApplied: "Thanks for connecting. I applied for the role. Would you refer me?",
        linkedinOpen: "Thanks for connecting. Is there a way you could refer me?",
        x: null,
      })),
    });
  } else if (task.includes("A check found problems")) {
    const { drafts } = JSON.parse(stdin) as { drafts: { id: string }[] };
    answer({ drafts: drafts.map((d) => ({ id: d.id, text: "I built a payments consumer in Java." })) });
  } else if (isResearch) {
    answer({
      overview: "Payments for internet businesses.",
      snapshot: null,
      hiring: null,
      recent: [
        { what: "Launched an API", when: null, source: "https://stripe.com/blog/api" },
        { what: "Unsourced rumour", when: null, source: "I just know" },
      ],
      stack: [{ name: "Ruby", source: "https://stripe.com/blog" }],
      roles: [
        { title: "Backend Intern", location: "Bengaluru", url: "https://stripe.com/jobs/1", fit: "strong", why: "Ledger project", gaps: null },
        { title: "Bad link", location: null, url: "javascript:alert(1)", fit: "weak", why: "x", gaps: null },
      ],
      people: [
        { name: "Sam Lee", title: "Engineering Manager", why: "Runs payments", profile: "sam", source: "https://stripe.com/blog" },
      ],
      angles: ["Both care about idempotency."],
      concerns: [],
      emailFormat: { pattern: "first.last", domain: "stripe.com", source: "not a link" },
    });
  } else {
    const input = JSON.parse(stdin) as { companyName: string; answers: unknown[] };
    const base = { roleHint: null, instructions: null, website: null, careersUrl: null, ats: null, openings: null, summary: null, question: null, options: null, reason: null };
    if (mode === "ambiguous" && !input.answers.length) {
      answer({ ...base, outcome: "ambiguous", companyName: null, question: "Which Mercury?", options: ["The bank", "The insurer"] });
    } else {
      answer({ ...base, outcome: "found", companyName: "Stripe", website: "https://stripe.com", careersUrl: "https://stripe.com/jobs", ats: "greenhouse", openings: "open", summary: "Payments." });
    }
  }
}
