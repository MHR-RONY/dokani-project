// Demonstrates: a same-origin check for cookie writes. Shop subdomains and the dashboard are same-site, so SameSite alone would not stop a shop page from posting to the dashboard.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { RequestHandler } from "express";
import { AppError } from "../lib/errors.ts";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// the design notes: shop subdomains and app. are same-site, so SameSite does not stop a shop
// page from posting to the dashboard. A cookie write must carry an Origin equal to its own host.
// Mounted after the internal and webhook routes, which use no cookies.
export const requireSameOrigin: RequestHandler = (req, _res, next) => {
  if (!WRITES.has(req.method) || !req.headers.cookie) {
    next();
    return;
  }
  let originHost: string | null;
  try {
    const origin = req.get("origin");
    originHost = origin ? new URL(origin).host.toLowerCase() : null;
  } catch {
    originHost = null;
  }
  if (originHost === null || originHost !== req.host.toLowerCase()) {
    next(new AppError(403, "ORIGIN_MISMATCH", "Request origin does not match the host"));
    return;
  }
  next();
};
