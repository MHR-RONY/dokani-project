// Demonstrates: host to shop resolution, custom-domain verification by DNS TXT, and the certificate ask for on-demand TLS. Every query names its tenant, and the one cross-tenant lookup states why.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { resolveTxt } from "node:dns/promises";
import type { Request } from "express";
import type { Types } from "mongoose";
import type { Domain as DomainDto, DomainStatus, DomainType, HostResolution, Theme, TenantStatus } from "@dokani/shared-types";
import { crossTenant } from "@dokani/tenant-core";
import { env } from "../../config/env.ts";
import { actorOf, audit } from "../../lib/audit.ts";
import { randomToken } from "../../lib/crypto.ts";
import { AppError, isDuplicateKey, notFound } from "../../lib/errors.ts";
import { iso, toObjectId } from "../../lib/http.ts";
import { isPlatformHost, isValidHostname, normalizeHost, platformLabel, RESERVED_LABELS } from "../../lib/host.ts";
import type { TenantCtx } from "../../middleware/tenantContext.ts";
import { assertWithinLimit } from "../subscriptions/subscriptions.service.ts";
import { Tenant, type TenantRecord } from "../tenants/tenant.model.ts";
import { Domain, type DomainRecord } from "./domain.model.ts";

// Replaced in tests; the real check asks public DNS.
export const dns = { resolveTxt: (name: string): Promise<string[][]> => resolveTxt(name) };

export function toDomainDto(d: DomainRecord): DomainDto {
  const target = env().CUSTOM_DOMAIN_TARGET_IP;
  const v = d.verification;
  return {
    id: String(d._id),
    tenantId: String(d.tenantId),
    hostname: d.hostname,
    type: d.type as DomainType,
    status: d.status as DomainStatus,
    isPrimary: d.isPrimary,
    ...(v
      ? {
          verification: {
            method: "txt" as const,
            recordName: v.recordName,
            token: v.token,
            ...(v.lastCheckedAt ? { lastCheckedAt: iso(v.lastCheckedAt) as string } : {}),
            ...(v.lastError ? { lastError: v.lastError } : {}),
          },
        }
      : {}),
    ...(d.type === "custom" && target ? { targetIp: target } : {}),
    ...(d.verifiedAt ? { verifiedAt: iso(d.verifiedAt) as string } : {}),
    createdAt: iso(d.createdAt) as string,
  };
}

// Every query names the tenant (the design notes): another shop's id simply is not found.
async function ownDomain(tenantId: Types.ObjectId, rawId: string): Promise<DomainRecord> {
  const id = toObjectId(rawId);
  const domain = id ? await Domain.findOne({ _id: id, tenantId }).lean<DomainRecord>() : null;
  if (!domain) throw notFound("Domain not found");
  return domain;
}

export async function listDomains(tenantId: Types.ObjectId): Promise<DomainDto[]> {
  const rows = await Domain.find({ tenantId }).sort({ isPrimary: -1, createdAt: 1 }).lean<DomainRecord[]>();
  return rows.map(toDomainDto);
}

const invalidHost = () =>
  new AppError(400, "VALIDATION_FAILED", "Validation failed", [{ path: "hostname", message: "Enter a domain such as shop.com" }]);

export async function addDomain(req: Request, ctx: TenantCtx, raw: string): Promise<DomainDto> {
  const hostname = normalizeHost(raw);
  if (!hostname || !isValidHostname(hostname) || isPlatformHost(hostname)) throw invalidHost();
  assertWithinLimit(ctx.subscription, "customDomains", await Domain.countDocuments({ tenantId: ctx.tenantId, type: "custom" }));
  try {
    const created = await Domain.create({
      tenantId: ctx.tenantId,
      hostname,
      type: "custom",
      status: "pending",
      isPrimary: false,
      verification: { method: "txt", recordName: `_dokani.${hostname}`, token: randomToken(18) },
    });
    const domain = created.toObject() as DomainRecord;
    await audit(req, ctx.tenantId, actorOf(ctx.user), { action: "domain.added", target: { type: "domain", id: domain._id, label: hostname } });
    return toDomainDto(domain);
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw new AppError(409, "CONFLICT", "This domain is already connected to a shop", [{ path: "hostname", message: "Taken" }]);
    }
    throw error;
  }
}

// Subdomains and verified domains are returned as they are. Shared with the platform route.
export const needsCheck = (d: DomainRecord): boolean => d.type !== "subdomain" && d.status !== "verified" && !!d.verification;

// DNS TXT check, then the row update. Every write names the row's own tenant. Shared with the platform route.
export async function checkTxt(domain: DomainRecord): Promise<{ updated: DomainRecord | null; lastError: string | undefined }> {
  const v = domain.verification;
  let lastError: string | undefined;
  try {
    const records = await dns.resolveTxt(v?.recordName ?? "");
    if (!records.some((chunks) => chunks.join("") === v?.token)) lastError = "TXT record has a different value";
  } catch {
    lastError = "TXT record not found";
  }
  const now = new Date();
  const updated = await Domain.findOneAndUpdate(
    { _id: domain._id, tenantId: domain.tenantId },
    lastError
      ? { $set: { status: "failed", "verification.lastCheckedAt": now, "verification.lastError": lastError } }
      : { $set: { status: "verified", verifiedAt: now, "verification.lastCheckedAt": now }, $unset: { "verification.lastError": 1 } },
    { returnDocument: "after" },
  ).lean<DomainRecord>();
  return { updated, lastError };
}

export async function verifyDomain(req: Request, ctx: TenantCtx, rawId: string): Promise<DomainDto> {
  const domain = await ownDomain(ctx.tenantId, rawId);
  if (!needsCheck(domain)) return toDomainDto(domain);
  const { updated, lastError } = await checkTxt(domain);
  if (!updated) throw notFound("Domain not found");
  await audit(req, ctx.tenantId, actorOf(ctx.user), {
    action: lastError ? "domain.verify_failed" : "domain.verified",
    target: { type: "domain", id: domain._id, label: domain.hostname },
    success: !lastError,
  });
  return toDomainDto(updated);
}

// ponytail: two writes, no transaction; for a moment the shop has no primary host. A
// transaction is the fix if the storefront ever reads it in that gap.
async function setPrimary(tenantId: Types.ObjectId, id: Types.ObjectId): Promise<void> {
  await Domain.updateMany({ tenantId, isPrimary: true, _id: { $ne: id } }, { $set: { isPrimary: false } });
  await Domain.updateOne({ _id: id, tenantId }, { $set: { isPrimary: true } });
}

export async function makePrimary(req: Request, ctx: TenantCtx, rawId: string): Promise<DomainDto[]> {
  const domain = await ownDomain(ctx.tenantId, rawId);
  if (domain.status !== "verified") throw new AppError(409, "INVALID_TRANSITION", "Verify the domain first");
  await setPrimary(ctx.tenantId, domain._id);
  await audit(req, ctx.tenantId, actorOf(ctx.user), { action: "domain.primary_changed", target: { type: "domain", id: domain._id, label: domain.hostname } });
  return listDomains(ctx.tenantId);
}

// The row is deleted (not set to `removed`), so the hostname is free for another shop.
// Shared with the platform route: delete the row, and hand "primary" back to the subdomain.
export async function dropDomain(domain: DomainRecord): Promise<void> {
  const { tenantId } = domain;
  if (domain.type === "subdomain") throw new AppError(409, "CONFLICT", "The default subdomain cannot be removed");
  if (domain.isPrimary) {
    const fallback = await Domain.findOne({ tenantId, type: "subdomain" }).lean<DomainRecord>();
    await Domain.updateOne({ _id: domain._id, tenantId }, { $set: { isPrimary: false } });
    if (fallback) await setPrimary(tenantId, fallback._id);
  }
  await Domain.deleteOne({ _id: domain._id, tenantId });
}

export async function removeDomain(req: Request, ctx: TenantCtx, rawId: string): Promise<void> {
  const domain = await ownDomain(ctx.tenantId, rawId);
  await dropDomain(domain);
  await audit(req, ctx.tenantId, actorOf(ctx.user), { action: "domain.removed", target: { type: "domain", id: domain._id, label: domain.hostname } });
}

// the design notes. Null for unknown, reserved, unverified, provisioning and closed hosts.
// ponytail: reads MongoDB every time. Add the Redis domain:<host> cache (1 h, `none` 60 s) when
// Redis runs on the VPS.
export async function resolveHost(raw: string | undefined | null): Promise<HostResolution | null> {
  const host = normalizeHost(raw);
  if (!host) return null;
  const label = platformLabel(host);
  if (label !== null ? RESERVED_LABELS.has(label) : isPlatformHost(host)) return null;
  const domain = await crossTenant("host lookup: the tenant is not known yet", () =>
    Domain.findOne({ hostname: host, status: "verified" }).lean<DomainRecord>().exec(),
  );
  if (!domain || (label !== null && domain.type !== "subdomain")) return null;
  const tenant = await Tenant.findById(domain.tenantId).lean<TenantRecord>();
  if (!tenant || tenant.status === "provisioning" || tenant.status === "closed") return null;
  const primary = domain.isPrimary
    ? domain
    : await Domain.findOne({ tenantId: tenant._id, isPrimary: true, status: "verified" }).lean<DomainRecord>();
  return {
    tenantId: String(tenant._id),
    slug: tenant.slug,
    theme: tenant.theme as Theme,
    status: tenant.status as TenantStatus,
    primaryHost: primary?.hostname ?? host,
  };
}

// Caddy on-demand TLS ask (the design notes): a certificate only for a host that resolves.
// A suspended shop still gets one, so it can show its "shop unavailable" page over HTTPS.
export const allowCertificate = async (raw: string | undefined): Promise<boolean> => (await resolveHost(raw)) !== null;
