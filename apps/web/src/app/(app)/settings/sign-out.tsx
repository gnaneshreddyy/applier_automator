"use client";

import { useState } from "react";
import { authClient } from "@/auth-client";

export function SignOut() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn-quiet"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await authClient.signOut();
        window.location.assign("/login");
      }}
    >
      Sign out
    </button>
  );
}
