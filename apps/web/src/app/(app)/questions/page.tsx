import type { Metadata } from "next";
import { AutoRefresh } from "@/components/form";
import { QuestionCard } from "@/components/question-card";
import { getDb } from "@/server/db/client";
import { listOpenQuestions } from "@/server/services/questions";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Questions" };

export default async function QuestionsPage() {
  const user = await requireUser();
  const open = await listOpenQuestions(await getDb(), user.id);
  return (
    <>
      <AutoRefresh seconds={20} />
      <h1>Questions</h1>
      {open.length === 0 ? (
        <p className="text-muted mt-2">Nothing is waiting on you. When something can&apos;t be decided without you, it shows up here and on Telegram.</p>
      ) : (
        <div className="mt-5 space-y-3">
          {open.map(({ question: q, companyName }) => (
            <QuestionCard key={q.id} id={q.id} prompt={q.prompt} options={q.options} company={companyName} />
          ))}
        </div>
      )}
    </>
  );
}
