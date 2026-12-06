// Demonstrates: the tenant-scoped repository handlers use. The tenant id is written last into every filter and document, so a forged one is overwritten, never trusted.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import {
  Types,
  type Model,
  type QueryFilter,
  type UpdateQuery,
  type ProjectionType,
  type QueryOptions,
  type PipelineStage,
} from "mongoose";
import { TenantScopeError } from "./plugin.ts";

/**
 * The only way handlers touch a tenant collection. Every filter gets the repo's tenantId
 * written last, so a tenantId in the caller's filter or document is overwritten, never trusted.
 * The tenantId must come from the resolved request context (host or verified membership).
 */
export function tenantRepo<T>(model: Model<T>, tenantId: Types.ObjectId) {
  if (!(tenantId instanceof Types.ObjectId)) throw new TenantScopeError("tenantRepo", model.modelName);
  const scope = (filter: QueryFilter<T> = {}) => ({ ...filter, tenantId }) as QueryFilter<T>;

  return {
    tenantId,
    find: (filter?: QueryFilter<T>, projection?: ProjectionType<T>, options?: QueryOptions<T>) =>
      model.find(scope(filter), projection, options),
    findOne: (filter?: QueryFilter<T>, projection?: ProjectionType<T>, options?: QueryOptions<T>) =>
      model.findOne(scope(filter), projection, options),
    findById: (id: Types.ObjectId | string) => model.findOne(scope({ _id: id } as QueryFilter<T>)),
    countDocuments: (filter?: QueryFilter<T>) => model.countDocuments(scope(filter)),
    create: (doc: Partial<T>) => model.create({ ...doc, tenantId } as T),
    updateOne: (filter: QueryFilter<T>, update: UpdateQuery<T>) => model.updateOne(scope(filter), update),
    updateMany: (filter: QueryFilter<T>, update: UpdateQuery<T>) => model.updateMany(scope(filter), update),
    findOneAndUpdate: (filter: QueryFilter<T>, update: UpdateQuery<T>, options?: QueryOptions<T>) =>
      model.findOneAndUpdate(scope(filter), update, options),
    deleteOne: (filter: QueryFilter<T>) => model.deleteOne(scope(filter)),
    deleteMany: (filter: QueryFilter<T>) => model.deleteMany(scope(filter)),
    aggregate: (pipeline: PipelineStage[] = []) => model.aggregate([{ $match: { tenantId } }, ...pipeline]),
  };
}

export type TenantRepo<T> = ReturnType<typeof tenantRepo<T>>;
