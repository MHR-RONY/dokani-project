// Demonstrates: hostname normalisation and slug rules: reserved labels, punycode, no IP literals, platform-host checks.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { env } from "../config/env.ts";

// the design notes step 3. These labels never resolve to a shop and cannot be a slug.
export const RESERVED_LABELS: ReadonlySet<string> = new Set([
  "www", "app", "api", "admin", "dashboard", "mail", "email", "smtp", "static", "cdn", "img",
  "images", "media", "assets", "status", "docs", "help", "support", "blog", "billing", "pay",
  "auth", "login", "account", "internal", "test", "staging", "dev", "demo", "dokani",
]);

// the design notes: lowercase a-z 0-9 and "-", 3 to 40 chars. A DNS label cannot start or end
// with "-", and "xx--" is reserved for punycode.
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export type SlugProblem = "invalid" | "reserved";

export function slugProblem(slug: string): SlugProblem | null {
  if (!SLUG.test(slug) || slug.slice(2, 4) === "--") return "invalid";
  return RESERVED_LABELS.has(slug) ? "reserved" : null;
}

// Lowercase, no port, no trailing dot, punycode. Null for IP literals, empty or too long hosts.
export function normalizeHost(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const host = raw.trim().toLowerCase();
  if (host.startsWith("[")) return null; // IPv6 literal
  const bare = host.replace(/:\d+$/, "").replace(/\.$/, "");
  if (bare === "" || bare.length > 253 || isIP(bare)) return null;
  const ascii = domainToASCII(bare);
  return ascii === "" || ascii.length > 253 ? null : ascii;
}

const HOSTNAME = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

export const isValidHostname = (host: string): boolean => HOSTNAME.test(host);

export const subdomainHost = (slug: string): string => `${slug}.${env().PLATFORM_DOMAIN}`;

// "shop" for "shop.<platform domain>". Null for the apex, deeper names and other domains.
export function platformLabel(host: string): string | null {
  const suffix = `.${env().PLATFORM_DOMAIN}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return label.includes(".") || label === "" ? null : label;
}

export const isPlatformHost = (host: string): boolean =>
  host === env().PLATFORM_DOMAIN || host.endsWith(`.${env().PLATFORM_DOMAIN}`);
