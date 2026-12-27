import type { TargetStatus } from "@/server/db/schema";
import { statusGroup, statusLabel } from "@/status";

export function Status({ status }: { status: TargetStatus }) {
  if (status === "offer") return <span className="text-good text-sm font-semibold">{statusLabel[status]}</span>;
  if (statusGroup[status] === "you") {
    return (
      <span className="bg-move-fill text-move rounded-md px-2 py-0.5 text-sm font-semibold whitespace-nowrap">{statusLabel[status]}</span>
    );
  }
  return <span className="text-muted text-sm whitespace-nowrap">{statusLabel[status]}</span>;
}
