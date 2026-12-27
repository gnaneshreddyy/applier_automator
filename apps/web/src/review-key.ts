import { createHash } from "node:crypto";
import type { FormReview } from "@applier/shared";

/** Names one exact version of a filled-in form, so an old button cannot approve something newer. */
export const reviewKey = ({ host, fields, agrees }: FormReview) =>
  createHash("sha256")
    .update(JSON.stringify([host, fields.map((f) => [f.label, f.value]), agrees]))
    .digest("base64url")
    .slice(0, 12);
