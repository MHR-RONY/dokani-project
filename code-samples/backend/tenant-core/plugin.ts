// Demonstrates: tenant isolation as a Mongoose plugin. Every query, aggregate and bulk write must carry exactly one concrete tenant id, or it throws.
// The only way past the guard is crossTenant(reason, fn), which needs a written reason and is easy to find with a search.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { AsyncLocalStorage } from "node:async_hooks";
import { Schema, Types, type Query, type Aggregate } from "mongoose";

// The one reviewed way to run a query that spans shops (host lookup, a user's own memberships,
// platform admin lists). Grep `crossTenant(` to audit every use. The reason must say why.
const crossTenantScope = new AsyncLocalStorage<string>();

export function crossTenant<T>(reason: string, fn: () => Promise<T>): Promise<T> {
  if (!reason.trim()) throw new Error("crossTenant needs a reason");
  return crossTenantScope.run(reason, fn);
}

const allowed = (filter: unknown): boolean => hasTenant(filter) || crossTenantScope.getStore() !== undefined;

/** Thrown when a query on a tenant collection has no single, concrete tenantId. */
export class TenantScopeError extends Error {
  constructor(op: string, model: string) {
    super(`${model}.${op} ran without a tenantId filter`);
    this.name = "TenantScopeError";
  }
}

// Every query op that takes a filter. estimatedDocumentCount has no filter, so it always throws.
const QUERY_OPS = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "countDocuments",
  "estimatedDocumentCount",
  "distinct",
  "updateOne",
  "updateMany",
  "replaceOne",
  "deleteOne",
  "deleteMany",
] as const;

/** A tenant filter must be one ObjectId. Operators such as $exists, $ne or $in do not count. */
export function hasTenant(filter: unknown): boolean {
  const value = (filter as { tenantId?: unknown } | null | undefined)?.tenantId;
  return value instanceof Types.ObjectId;
}

/**
 * Add to every tenant-owned schema. Adds `tenantId` (required, immutable) and rejects
 * any query, aggregate or bulkWrite that is not scoped to exactly one tenant.
 * The only escape is `crossTenant(reason, fn)` above.
 */
export function tenantPlugin(schema: Schema): void {
  if (!schema.path("tenantId")) {
    schema.add({
      // No single-field index: every tenant schema declares compound indexes that start with tenantId.
      tenantId: { type: Schema.Types.ObjectId, ref: "Tenant", required: true, immutable: true },
    });
  }

  schema.pre<Query<unknown, unknown>>([...QUERY_OPS], { document: false, query: true }, function () {
    const op = (this as unknown as { op?: string }).op ?? "query"; // Query.op exists at runtime but is not in the types
    if (!allowed(this.getFilter())) throw new TenantScopeError(op, this.model.modelName);
  });

  schema.pre<Aggregate<unknown>>("aggregate", function () {
    const first = this.pipeline()[0] as { $match?: unknown } | undefined;
    if (!allowed(first?.$match)) throw new TenantScopeError("aggregate", this.model()?.modelName ?? "?");
  });

  schema.pre("bulkWrite", function (ops) {
    for (const op of ops) {
      const body = Object.values(op)[0] as { filter?: unknown; document?: unknown };
      if (!allowed(body.filter ?? body.document)) throw new TenantScopeError("bulkWrite", this.modelName);
    }
  });
}
