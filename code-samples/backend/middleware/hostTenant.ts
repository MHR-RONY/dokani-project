// Demonstrates: the storefront API takes its tenant from the request host only, never from the body or query.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { RequestHandler } from "express";
import type { HostResolution } from "@dokani/shared-types";
import { tenantNotFound } from "../lib/errors.ts";
import { resolveHost } from "../modules/domains/domains.service.ts";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      hostTenant?: HostResolution;
    }
  }
}

// Storefront context (the design notes): the tenant comes from the request host only.
// req.host reads X-Forwarded-Host only from a loopback peer (trust proxy "loopback"). A suspended
// shop answers 404 TENANT_NOT_FOUND on the store API. For the /store routes built in 2.3/2.4.
export const hostTenant: RequestHandler = async (req, _res, next) => {
  const resolved = await resolveHost(req.host);
  if (!resolved || resolved.status === "suspended") throw tenantNotFound();
  req.hostTenant = resolved;
  next();
};
