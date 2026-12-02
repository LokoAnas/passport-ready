/** Step runner: every agent invocation is a visible, timed pipeline step. */
import { finishStep, startStep } from "@/lib/store/repo";

export async function step<T>(runId: string, agent: string, label: string, fn: () => Promise<T>, detail?: (r: T) => string): Promise<T> {
  const s = await startStep(runId, agent, label);
  try {
    const r = await fn();
    await finishStep(s.id, "done", detail ? detail(r) : null);
    return r;
  } catch (e) {
    await finishStep(s.id, "error", (e as Error).message.slice(0, 500));
    throw e;
  }
}

export async function skip(runId: string, agent: string, label: string, why: string) {
  const s = await startStep(runId, agent, label);
  await finishStep(s.id, "skipped", why);
}
