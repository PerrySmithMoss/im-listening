import { createClient, type RedisModules, type RedisFunctions, type RedisScripts, type RespVersions, type TypeMapping } from "redis";

export function createRedisClient(url: string) {
  let connectedOnce = false;
  const client = createClient<RedisModules, RedisFunctions, RedisScripts, RespVersions, TypeMapping>({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5000,
      // Readiness pings every five seconds. Close an idle socket so a sent ping cannot keep the sampler pending.
      socketTimeout: 10_000,
      reconnectStrategy: (retries) => {
        // Fail a bad startup promptly. Once serving, a Redis rollout can outlast
        // those retries and returning false permanently closes this client.
        if (!connectedOnce && retries >= 5) return false;
        return Math.min(100 * 2 ** retries, 2_000);
      },
    },
  });
  client.once("ready", () => { connectedOnce = true; });
  return client;
}
