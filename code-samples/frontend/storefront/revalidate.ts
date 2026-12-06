// Demonstrates: an internal cache-revalidation endpoint. Constant-time token check, a body cap, and all-or-nothing validation of tags.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { createHash, timingSafeEqual } from "node:crypto";
import { isTenantTag } from "./tags";

// POST /_internal/revalidate (the design notes, the design notes), ported from Outland's
// /internal/revalidate. The API calls it after admin writes:
//   X-Internal-Token: <INTERNAL_TOKEN>   { "tags": ["tenant:<id>:products", ...] }
// Every tag must be a tenant tag this app produces (lib/tags.ts). Unset token = every call refused.
// Caddy answers 404 for /_internal/ on public hosts; the token is the second lock.

const MAX_BODY_BYTES = 4096;
const MAX_TAGS = 50;

// Hash both sides first so the compared buffers always have equal length.
function tokenMatches(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const fail = (status: number, code: string, message: string) =>
  Response.json({ success: false, error: { code, message } }, { status, headers: { "cache-control": "no-store" } });

export async function handleRevalidate(
  request: Request,
  deps: { token: string | undefined; revalidate: (tag: string) => void },
): Promise<Response> {
  if (!deps.token || !tokenMatches(request.headers.get("x-internal-token"), deps.token)) {
    return fail(401, "UNAUTHENTICATED", "Unauthorized");
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return fail(413, "PAYLOAD_TOO_LARGE", "Body too large");
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return fail(400, "BAD_REQUEST", "Invalid body");
  }
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return fail(413, "PAYLOAD_TOO_LARGE", "Body too large");

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "BAD_REQUEST", "Invalid JSON");
  }
  const tags = (body as { tags?: unknown } | null)?.tags;
  if (!Array.isArray(tags) || tags.length === 0 || tags.length > MAX_TAGS) {
    return fail(400, "VALIDATION_FAILED", `tags must be a non-empty array of at most ${MAX_TAGS}`);
  }
  // All or nothing: one bad tag refuses the whole call, so a typo is noticed.
  if (!tags.every(isTenantTag)) return fail(400, "VALIDATION_FAILED", "Unknown tag");

  const unique = [...new Set(tags)];
  for (const tag of unique) deps.revalidate(tag);
  return Response.json({ success: true, data: { revalidated: unique.length } }, { headers: { "cache-control": "no-store" } });
}
