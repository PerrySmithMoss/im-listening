import { setTimeout as delay } from "node:timers/promises";

export function onShutdown(routeDrainSeconds: number, stop: () => Promise<void>) {
  let stopping = false;
  async function shutdown(signal: NodeJS.Signals) {
    if (stopping) return;
    stopping = true;
    // Swarm retires the task before Traefik's next poll. Keep HTTP, readiness
    // and both dependency clients working for requests using the old route.
    if (signal === "SIGTERM" && routeDrainSeconds > 0) {
      console.log("Waiting for route removal before closing HTTP");
      await delay(routeDrainSeconds * 1000);
    }
    await stop();
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void shutdown(signal).catch(() => { process.exitCode = 1; });
    });
  }
}
