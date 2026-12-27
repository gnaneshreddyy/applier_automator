import { claimResponse, pairResponse, PROTOCOL_VERSION, type ClaimRequest, type JobReport, type Lane } from "@applier/shared";

export class HubError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

async function post(hubUrl: string, path: string, body: object, token?: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(new URL(path, hubUrl), {
      method: "POST",
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new HubError(`Could not reach ${new URL(hubUrl).host}`);
  }
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new HubError(data?.error ?? `${new URL(hubUrl).host} answered ${response.status}`, response.status);
  return data;
}

export const pair = async (hubUrl: string, code: string, name: string) =>
  pairResponse.parse(await post(hubUrl, "/api/worker/pair", { code, name }));

export class Hub {
  private readonly url: string;
  private readonly token: string;

  constructor(url: string, token: string) {
    this.url = url;
    this.token = token;
  }

  async claim(claude: ClaimRequest["claude"], lane: Lane) {
    const body: ClaimRequest = { protocol: PROTOCOL_VERSION, lane, claude };
    return claimResponse.parse(await post(this.url, "/api/worker/claim", body, this.token)).job;
  }

  /** False means the job was taken away, for example because the person closed that company. */
  async heartbeat(jobId: string, leaseId: string, activity?: string) {
    try {
      await post(this.url, `/api/worker/jobs/${jobId}/heartbeat`, { leaseId, activity }, this.token);
    } catch (error) {
      if (error instanceof HubError && error.status === 409) return false;
      // A dropped connection is not a reason to throw work away; the lease outlasts a few misses.
    }
    return true;
  }

  /** Someone sent a form themselves. Worth several tries, because nothing else will ever say so. */
  async submitted(targetId: string, proof: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        await post(this.url, "/api/worker/submitted", { targetId, proof }, this.token);
        return;
      } catch (error) {
        if (attempt === 6 || (error instanceof HubError && error.status && error.status < 500)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
      }
    }
  }

  async finish(jobId: string, leaseId: string, report: JobReport) {
    for (let attempt = 1; ; attempt++) {
      try {
        await post(this.url, `/api/worker/jobs/${jobId}/finish`, { leaseId, report }, this.token);
        return;
      } catch (error) {
        if (error instanceof HubError && error.status === 409) return;
        if (attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
      }
    }
  }
}
