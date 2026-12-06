// Demonstrates: an SSRF-safe HTTPS client for an address a shop owner typed in. HTTPS only, DNS resolved and checked against private and reserved ranges, the connection pinned to the checked address, no redirects, time and size caps.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { lookup as dnsLookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { ProviderError } from "./types.ts";

// the design notes (SSRF rule). The API calls an address a shop owner typed in, so every
// call: https only, resolve the host name, refuse private and reserved addresses, connect to the
// address that was checked (not a second lookup), never follow a redirect, cap time and size.
// Nothing here logs a header, a body or a url.

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type HostLookup = (host: string) => Promise<ResolvedAddress[]>;

export interface SafeFetchInit {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  /** Exact host names (lower case). When set, any other host is refused before DNS. */
  allowedHosts?: readonly string[];
  /** Tests inject this to return a chosen address. */
  lookup?: HostLookup;
}

export interface SafeFetchResult {
  /** The HTTP status. A 4xx or 5xx with a JSON body is returned, not thrown: the adapter decides. */
  status: number;
  json: unknown;
}

type V4 = [number, number, number, number];

function parseV4(ip: string): V4 | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const n = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return n.every((x) => x >= 0 && x <= 255) ? (n as V4) : null;
}

// Not globally routable: private, loopback, link-local (cloud metadata 169.254.169.254), CGNAT,
// documentation and benchmark ranges, multicast and reserved.
function forbiddenV4([a, b, c]: V4): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function parseV6(input: string): number[] | null {
  let ip = input.split("%")[0] ?? "";
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (tail) {
    const v4 = parseV4(tail[1] as string);
    if (!v4) return null;
    ip = `${ip.slice(0, -(tail[1] as string).length)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 ? head.length !== 8 : head.length + rest.length > 7) return null;
  const groups = halves.length === 1 ? head : [...head, ...new Array<string>(8 - head.length - rest.length).fill("0"), ...rest];
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : Number.NaN));
  return nums.every((n) => !Number.isNaN(n)) ? nums : null;
}

function forbiddenV6(groups: number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  // ::/96 (includes :: and ::1) and ::ffff:0:0/96 (IPv4-mapped, refused whatever it maps to).
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0 || g5 === 0xffff)) return true;
  // NAT64 64:ff9b::/96 embeds an IPv4 address in the last 32 bits.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return forbiddenV4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  // 6to4 2002::/16 embeds it right after the prefix.
  if (g0 === 0x2002) return forbiddenV4([g1 >> 8, g1 & 255, g2 >> 8, g2 & 255]);
  return (
    (g0 & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (g0 & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (g0 & 0xffc0) === 0xfec0 || // fec0::/10 site-local (deprecated)
    (g0 & 0xff00) === 0xff00 || // ff00::/8 multicast
    (g0 === 0x2001 && (g1 === 0 || g1 === 0xdb8)) // Teredo and documentation
  );
}

// Pure. Anything that is not a well-formed address counts as forbidden (fail closed).
export function isForbiddenAddress(raw: string): boolean {
  const ip = raw.trim().replace(/^\[|\]$/g, "");
  const v4 = parseV4(ip);
  if (v4) return forbiddenV4(v4);
  if (ip.includes(":")) {
    const v6 = parseV6(ip);
    return v6 ? forbiddenV6(v6) : true;
  }
  return true;
}

const defaultLookup: HostLookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));

const refused = () => new ProviderError("The payment provider address is not allowed");

export async function safeFetchJson(rawUrl: string, init: SafeFetchInit = {}, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 256 * 1024;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw refused();
  }
  const host = url.hostname.toLowerCase();
  // IP literals are refused outright: a certificate is issued for a name, and a literal skips DNS.
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !host.includes(".") ||
    isIP(host.replace(/^\[|\]$/g, "")) !== 0
  ) {
    throw refused();
  }
  if (opts.allowedHosts && !opts.allowedHosts.some((allowed) => allowed.toLowerCase() === host)) throw refused();

  // dns.lookup runs on the libuv threadpool (4 threads), so a name whose server never answers would
  // hold a thread; the deadline below frees this request, not the thread. ponytail: the thread stays
  // busy until the OS resolver gives up; use dns.Resolver with its own timeout if that ever bites.
  let addresses: ResolvedAddress[];
  let timer: NodeJS.Timeout | undefined;
  try {
    addresses = await Promise.race([
      (opts.lookup ?? defaultLookup)(host),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("lookup timeout")), timeoutMs);
      }),
    ]);
  } catch {
    throw new ProviderError("The payment provider address could not be resolved");
  } finally {
    clearTimeout(timer);
  }
  // One bad address in the answer is enough to refuse: the resolver could hand out either.
  if (addresses.length === 0 || addresses.some((a) => isForbiddenAddress(a.address))) throw refused();
  // Every address was checked; prefer IPv4 so a box with no IPv6 route still connects.
  const target = (addresses.find((a) => a.family === 4) ?? addresses[0]) as ResolvedAddress;

  return new Promise<SafeFetchResult>((resolve, reject) => {
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
    };
    const fail = (message?: string) => settle(() => reject(new ProviderError(message)));

    // The connection goes to the address checked above. With all: true (autoSelectFamily) Node
    // expects a list back.
    const pinned: LookupFunction = (_name, options, callback) => {
      if (options.all) callback(null, [{ address: target.address, family: target.family }]);
      else callback(null, target.address, target.family);
    };

    try {
      const body = init.body;
      const req = request(
        {
          protocol: "https:",
          host,
          port: 443,
          path: `${url.pathname}${url.search}`,
          method: init.method ?? "GET",
          headers: { accept: "application/json", ...(init.headers ?? {}), ...(body !== undefined ? { "content-length": String(Buffer.byteLength(body)) } : {}) },
          lookup: pinned,
          servername: host,
          agent: false,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.resume();
            req.destroy();
            fail("The payment provider answered with a redirect");
            return;
          }
          const declared = Number(res.headers["content-length"]);
          if (Number.isFinite(declared) && declared > maxBytes) {
            req.destroy();
            fail("The payment provider answer is too large");
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) {
              req.destroy();
              fail("The payment provider answer is too large");
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () =>
            settle(() => {
              try {
                resolve({ status, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown });
              } catch {
                reject(new ProviderError("The payment provider answered with something that is not JSON"));
              }
            }),
          );
          res.on("error", () => fail("The payment provider connection failed"));
          res.on("close", () => fail("The payment provider connection closed early"));
        },
      );
      timer = setTimeout(() => {
        req.destroy();
        fail("The payment provider did not answer in time");
      }, timeoutMs);
      req.on("error", () => fail("The payment provider could not be reached"));
      if (body !== undefined) req.write(body);
      req.end();
    } catch {
      fail("The payment provider request could not be built");
    }
  });
}
