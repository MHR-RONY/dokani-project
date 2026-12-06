// Demonstrates: a small LRU and TTL host resolver. A failed lookup is not cached, and the upgrade path is written next to the limit.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { HostResolution } from "@dokani/shared-types";

// Host -> tenant lookup with an in-process LRU/TTL cache (the design notes).
// ponytail: per-process Map, so each PM2 worker keeps its own copy and a domain change shows up
// after at most TTL_MS. Move to Redis `domain:<host>` (1 h, cleared on change) when the API clears it.
export const TTL_MS = 60_000;
const MAX_ENTRIES = 1000;

/** null = the API said this host belongs to no shop. Throws when the API could not answer. */
export type Lookup = (host: string) => Promise<HostResolution | null>;

type Entry = { value: HostResolution | null; expires: number };

export function createResolver(lookup: Lookup, opts: { ttlMs?: number; max?: number; now?: () => number } = {}) {
  const ttl = opts.ttlMs ?? TTL_MS;
  const max = opts.max ?? MAX_ENTRIES;
  const now = opts.now ?? Date.now;
  const cache = new Map<string, Entry>();

  return async function resolve(host: string): Promise<HostResolution | null> {
    const hit = cache.get(host);
    cache.delete(host);
    if (hit && hit.expires > now()) {
      cache.set(host, hit); // re-insert: Map order is the LRU order
      return hit.value;
    }
    // A failed lookup throws and is not cached, so the next request asks again.
    const value = await lookup(host);
    cache.set(host, { value, expires: now() + ttl });
    if (cache.size > max) cache.delete(cache.keys().next().value as string);
    return value;
  };
}

// GET /api/v1/internal/domains/resolve (the design notes): loopback + X-Internal-Token.
export const apiLookup: Lookup = async (host) => {
  const base = process.env.API_INTERNAL_URL;
  const token = process.env.INTERNAL_TOKEN;
  if (!base || !token) throw new Error("API_INTERNAL_URL and INTERNAL_TOKEN must be set");
  const res = await fetch(
    `${base.replace(/\/+$/, "")}/api/v1/internal/domains/resolve?host=${encodeURIComponent(host)}`,
    { headers: { "x-internal-token": token, accept: "application/json" }, cache: "no-store" },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`host resolve failed with status ${res.status}`);
  const body = (await res.json()) as { success: boolean; data?: HostResolution };
  if (!body.success || !body.data) throw new Error("host resolve returned no data");
  return body.data;
};

export const resolveHost = createResolver(apiLookup);
