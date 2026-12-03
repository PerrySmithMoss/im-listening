import { createClient, type RedisModules, type RedisFunctions, type RedisScripts, type RespVersions, type TypeMapping } from "redis";

export function createRedisClient(url: string) {
  return createClient<RedisModules, RedisFunctions, RedisScripts, RespVersions, TypeMapping>({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5000,
      // Readiness pings every five seconds. Close an idle socket so a sent ping cannot keep the sampler pending.
      socketTimeout: 10_000,
      reconnectStrategy: (retries) => retries < 5 ? Math.min(100 * 2 ** retries, 2000) : false,
    },
  });
}
