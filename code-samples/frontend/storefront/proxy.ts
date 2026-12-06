// Demonstrates: host to shop to theme in the storefront proxy. The URL is rewritten to a per-tenant, per-theme path, so the page cache key is tenant-specific.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { NextResponse, type NextRequest } from "next/server";
import { normalizeHost } from "@/lib/host";
import { decide, stripTenantHeaders } from "@/lib/routing";
import { resolveHost } from "@/lib/tenant";

// Next 16 name for middleware. Host -> tenant -> rewrite to /_sites/<tenantId>/<path>
// (the design notes, the design notes). The tenant never comes from the browser.

const notFound = () => new NextResponse("Not found", { status: 404, headers: { "cache-control": "no-store" } });

export async function proxy(request: NextRequest) {
  const host = normalizeHost(request.headers.get("host"));
  if (!host) return notFound();

  let resolution;
  try {
    resolution = await resolveHost(host);
  } catch (error) {
    console.error("proxy: host resolve failed:", error instanceof Error ? error.message : error);
    return new NextResponse("Service unavailable", { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } });
  }

  const url = request.nextUrl;
  const protocol = request.headers.get("x-forwarded-proto") === "http" ? "http" : "https";
  const decision = decide({ host, pathname: url.pathname, search: url.search, protocol }, resolution);

  switch (decision.kind) {
    case "not_found":
      return notFound();
    case "unavailable":
      return new NextResponse("This shop is currently unavailable.", {
        status: 503,
        headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
      });
    case "redirect":
      return NextResponse.redirect(decision.location, 308);
    case "rewrite": {
      const target = url.clone();
      target.pathname = decision.pathname;
      return NextResponse.rewrite(target, { request: { headers: stripTenantHeaders(request.headers) } });
    }
  }
}

export const config = {
  // Static files, the internal revalidate route and same-origin /api (Caddy or dev rewrites) skip the proxy.
  matcher: ["/((?!_next/static|_next/image|api/|_internal/|favicon.ico|couriers/).*)"],
};
