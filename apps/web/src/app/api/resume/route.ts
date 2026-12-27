import { getDb } from "@/server/db/client";
import { getResumeFile } from "@/server/services/profile";
import { currentUser } from "@/server/session";

export async function GET() {
  const user = await currentUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  const file = await getResumeFile(await getDb(), user.id);
  if (!file) return new Response("No resume uploaded yet.", { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
