import type { FormReview, FormState } from "@applier/shared";
import type { ReactNode } from "react";
import { approveCompanyForm, fillCompanyForm, markCompany, undoApplied } from "@/app/actions";
import { ConfirmSubmit, Submit } from "@/components/form";
import { ago } from "@/format";
import { reviewKey } from "@/review-key";
import type { getTarget } from "@/server/services/targets";
import { Fold, Part } from "./parts";

type Company = NonNullable<Awaited<ReturnType<typeof getTarget>>>;

/** Filling in and sending the company's own form: what is on it, and whose move it is. */
export function FormPanel({ target: t }: { target: Company }) {
  if (!t.application || !t.role) return null;
  const { form } = t;
  const isBusy = t.live.some((j) => j.type === "fill_form" || j.type === "submit_form");
  if (form?.state === "submitted") {
    return (
      <Panel>
        <p className="text-good font-medium">Applied {ago(new Date(form.at))}</p>
        <p className="text-muted mt-1 max-w-prose text-sm">Their site said: “{form.proof}”</p>
      </Panel>
    );
  }
  if (t.status === "applied") {
    return (
      <Panel>
        <p>You marked this one as applied.</p>
        <form action={undoApplied.bind(null, t.id)} className="mt-3">
          <Submit className="btn-quiet" pendingText="Saving">
            I haven&apos;t applied yet
          </Submit>
        </form>
      </Panel>
    );
  }
  if (isBusy || (t.status !== "ready" && !form)) return null;

  const again = (label: string, className = "btn-quiet", host: string | null = null) => (
    <form action={fillCompanyForm.bind(null, t.id, host)}>
      <Submit className={className} pendingText="Starting">
        {label}
      </Submit>
    </form>
  );
  return <Panel>{form ? <Body id={t.id} title={t.role.title} form={form} again={again} /> : <Start again={again} />}</Panel>;
}

type Again = (label: string, className?: string, host?: string | null) => ReactNode;

const Start = ({ again }: { again: Again }) => (
  <>
    <p className="max-w-prose">I can fill in their form with your details, resume and answers. You see everything before it is sent.</p>
    <div className="mt-3">{again("Fill in their form", "btn")}</div>
  </>
);

function Body({ id, title, form, again }: { id: string; title: string; form: Exclude<FormState, { state: "submitted" }>; again: Again }) {
  switch (form.state) {
    case "asking":
      return <p className="max-w-prose">Their form asks something only you know. Answer above and I&apos;ll carry on.</p>;
    case "stopped":
      return (
        <>
          <p className="font-medium">The form isn&apos;t filled in</p>
          <p className="text-muted mt-1 max-w-prose text-sm">{form.reason}.</p>
          {form.unknownHost && <p className="mt-2 max-w-prose text-sm">Look at the job&apos;s page first. If it really is theirs, I&apos;ll put your details in there.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {form.unknownHost ? again(`It's theirs, fill it in`, "btn-quiet", form.unknownHost) : again("Try again")}
          </div>
        </>
      );
    case "unconfirmed":
      return (
        <>
          <p className="text-move font-medium">It may have gone through</p>
          <p className="mt-1 max-w-prose text-sm">{form.note}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <form action={markCompany.bind(null, id)}>
              <input type="hidden" name="status" value="applied" />
              <Submit pendingText="Saving">It went through</Submit>
            </form>
            <form action={fillCompanyForm.bind(null, id, null)}>
              <ConfirmSubmit confirm="It didn't, fill it in again" cancel="Not sure yet">
                It didn&apos;t
              </ConfirmSubmit>
            </form>
          </div>
        </>
      );
    case "review":
      return <Review id={id} title={title} review={form.review} note={form.note} again={again} />;
  }
}

const BY = { profile: "From your profile", you: "Your answer", written: "Written for this form" };

function Review({ id, title, review, note, again }: { id: string; title: string; review: FormReview; note: string | null; again: Again }) {
  const needsHands = review.todo.length > 0;
  return (
    <>
      <p className="font-medium">
        {needsHands ? "Filled in, and it needs you to finish it" : `Ready to send for ${title}`}
      </p>
      <p className="text-muted mt-0.5 text-sm">On {review.host}. Nothing has been sent.</p>
      {note && <p className="text-move mt-2 max-w-prose text-sm">{note}.</p>}
      {needsHands && (
        <>
          <p className="mt-3 text-sm">In the browser window on your laptop:</p>
          <ol className="mt-1.5 max-w-prose list-decimal space-y-1 pl-5 text-sm">
            {review.todo.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="text-muted mt-2 max-w-prose text-sm">I&apos;ll notice when it goes through and mark it as applied. If the window is gone, fill it in again.</p>
        </>
      )}
      <div className="border-rule mt-4 border-y">
        <Fold title="Everything on the form" note={review.fields.length} open={!needsHands}>
          <dl className="space-y-3 text-sm">
            {review.fields.map((f, index) => (
              <div key={index} className="max-w-prose">
                <dt className="font-medium">
                  {f.label} <span className="text-muted font-normal">{BY[f.by]}</span>
                </dt>
                <dd className="mt-0.5 break-words whitespace-pre-line">{f.value.replaceAll(" | ", ", ")}</dd>
              </div>
            ))}
          </dl>
          {review.blank.length > 0 && <p className="text-muted mt-4 max-w-prose text-sm">Left empty, and not required: {review.blank.join(", ")}. To fill these in next time, add them to your saved answers in Profile.</p>}
        </Fold>
      </div>
      {!needsHands && review.agrees.length > 0 && (
        <div className="mt-3 max-w-prose text-sm">
          <p className="font-medium">Sending it also agrees to:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {review.agrees.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {!needsHands && (
          <form action={approveCompanyForm.bind(null, id, reviewKey(review))}>
            <Submit pendingText="Sending">Approve and send</Submit>
          </form>
        )}
        {again("Fill it in again")}
      </div>
    </>
  );
}

const Panel = ({ children }: { children: ReactNode }) => (
  <Part id="form" title="Their application form">
    <div className="panel p-4">{children}</div>
  </Part>
);
