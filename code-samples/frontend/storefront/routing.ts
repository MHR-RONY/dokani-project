// Demonstrates: the proxy decision as a pure function, so it is tested without Next. A total record over themes fails the build when a theme has no route subtree.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { HostResolution, Theme } from "@dokani/shared-types";
import { TENANT_ID, normalizeHost } from "./host";

// What the proxy does with one request, kept pure so it is tested without Next.
export type Decision =
  | { kind: "not_found" }
  | { kind: "unavailable" }
  | { kind: "redirect"; location: string }
  | { kind: "rewrite"; pathname: string };

export const SITES_PREFIX = "/_sites";

// Every theme has its own route subtree, src/app/%5Fsites/<theme>/, with its own layout, so a shop
// loads only its own theme's code and CSS (the design notes, the design notes). Record<Theme, ...> fails
// the build when shared-types gains a theme that has no subtree here.
const THEME_SEGMENTS: Record<Theme, true> = { outland: true, tayaaki: true, nextgear: true, gramerbazar: true };
export const isThemeSegment = (t: unknown): t is Theme => typeof t === "string" && Object.hasOwn(THEME_SEGMENTS, t);

export const sitePath = (theme: Theme, tenantId: string, host: string, pathname: string) =>
  `${SITES_PREFIX}/${theme}/${tenantId}/${host}${pathname === "/" ? "" : pathname}`;

export function decide(
  req: { host: string; pathname: string; search: string; protocol: "http" | "https" },
  res: HostResolution | null,
): Decision {
  if (!res || !TENANT_ID.test(res.tenantId) || !isThemeSegment(res.theme)) return { kind: "not_found" };
  // The host goes into a path segment and a redirect, so it must be a clean hostname.
  if (normalizeHost(res.primaryHost) !== res.primaryHost) return { kind: "not_found" };
  // the design notes step 7. The API already drops provisioning and closed shops.
  if (res.status === "provisioning" || res.status === "closed") return { kind: "not_found" };
  if (res.status === "suspended") return { kind: "unavailable" };
  // Step 8: one address per shop, so search engines and the cache see one copy.
  if (req.host !== res.primaryHost) {
    return { kind: "redirect", location: `${req.protocol}://${res.primaryHost}${req.pathname}${req.search}` };
  }
  // The primary host rides along as a segment: server fetches send it as X-Forwarded-Host, and a
  // page cannot read request headers without losing its cache. Always prefixed, so a browser asking
  // for /_sites/<theme>/<other tenant>/x lands on /_sites/<theme>/<this tenant>/<host>/_sites/..., a 404.
  return { kind: "rewrite", pathname: sitePath(res.theme, res.tenantId, res.primaryHost, req.pathname) };
}

// The tenant comes from the host only. Any x-tenant-* header a browser sends is dropped before
// the page runs.
export function stripTenantHeaders(headers: Headers): Headers {
  const out = new Headers(headers);
  for (const name of [...out.keys()]) {
    if (name.toLowerCase().startsWith("x-tenant-")) out.delete(name);
  }
  return out;
}
