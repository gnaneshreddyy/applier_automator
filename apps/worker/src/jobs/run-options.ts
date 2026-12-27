export interface RunOptions {
  signal: AbortSignal;
  onActivity: (activity: string) => void;
  /** Left out, Claude Code uses the default for the plan. */
  model?: string;
}
