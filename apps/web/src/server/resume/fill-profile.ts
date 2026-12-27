import type { Db } from "../db/client.ts";
import { getProfile, getResumeFile, isBlank, profileInput, saveProfile, type ProfileField, type ProfileInput } from "../services/profile.ts";
import { extractDetails } from "./extract.ts";
import { readPdf } from "./read-pdf.ts";

export interface FillResult {
  /** False when the file is damaged or is a picture of a resume, so there is no text to read. */
  readable: boolean;
  filled: ProfileField[];
}

/** Copies what the saved resume says into the profile. What the person typed wins unless they ask otherwise. */
export async function fillProfileFromResume(db: Db, userId: string, { replace }: { replace: boolean }): Promise<FillResult> {
  const file = await getResumeFile(db, userId);
  if (!file) return { readable: false, filled: [] };

  let found: ReturnType<typeof extractDetails>;
  try {
    found = extractDetails(await readPdf(file.bytes));
  } catch (error) {
    console.error("Resume could not be read:", (error as Error).message);
    return { readable: false, filled: [] };
  }

  const current = await getProfile(db, userId);
  const changes: Partial<ProfileInput> = {};
  for (const [name, value] of Object.entries(found)) {
    const field = name as ProfileField;
    if (!replace && !isBlank(current[field])) continue;
    // The same checks as typed answers: a resume is just another source that can contain anything.
    const checked = profileInput.shape[field].safeParse(value);
    if (checked.success && !isBlank(checked.data)) Object.assign(changes, { [field]: checked.data });
  }
  const filled = Object.keys(changes) as ProfileField[];
  if (filled.length) await saveProfile(db, userId, changes);
  return { readable: Object.keys(found).length > 0, filled };
}
