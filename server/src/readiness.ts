const sampleIntervalMs = 5_000;
const maxSampleAgeMs = 15_000;

export function watchReadiness(checks: readonly (() => Promise<unknown>)[]) {
  let healthy = false;
  let checkedAt = 0;
  let pending = false;
  let stopped = false;

  async function sample() {
    if (pending) return;
    pending = true;
    const results = await Promise.allSettled(checks.map(async (check) => check()));
    healthy = results.every((result) => result.status === "fulfilled");
    checkedAt = Date.now();
    pending = false;
  }

  const initialSample = sample();
  const timer = setInterval(() => { void sample(); }, sampleIntervalMs);
  timer.unref();

  return {
    initialSample,
    isReady: () => !stopped && healthy && Date.now() - checkedAt < maxSampleAgeMs,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
