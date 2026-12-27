import { z } from "zod";
import { getDb } from "@/server/db/client";
import { resumePdf } from "@/server/services/application";
import { currentUser } from "@/server/session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  const id = z.uuid().safeParse((await params).id);
  const file = id.success ? await resumePdf(await getDb(), user.id, id.data) : null;
  if (!file) return new Response("No resume has been written for this company yet.", { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
