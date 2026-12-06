// Demonstrates: the cross-tenant test habit. Queries without a tenant throw, tenant A cannot read or change tenant B, a forged tenant id is overwritten, and the escape hatch works only inside its callback.
// Runs against an in-memory MongoDB with the Node test runner. Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Schema, Types } from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { crossTenant, tenantPlugin, tenantRepo, TenantScopeError } from "../src/index.ts";

const schema = new Schema({ name: { type: String, required: true } });
schema.plugin(tenantPlugin);
schema.index({ tenantId: 1, name: 1 });
const Product = mongoose.model("Product", schema);

const A = new Types.ObjectId();
const B = new Types.ObjectId();
const repoA = tenantRepo(Product, A);
const repoB = tenantRepo(Product, B);
let mongo: MongoMemoryServer;
let aId: Types.ObjectId;
let bId: Types.ObjectId;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  aId = (await repoA.create({ name: "a-item" }))._id;
  bId = (await repoB.create({ name: "b-secret" }))._id;
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("a query without a tenantId throws", async () => {
  await assert.rejects(() => Product.find({ name: "b-secret" }).exec(), TenantScopeError);
  await assert.rejects(() => Product.findById(bId).exec(), TenantScopeError);
  await assert.rejects(() => Product.countDocuments().exec(), TenantScopeError);
  await assert.rejects(() => Product.updateMany({}, { name: "x" }).exec(), TenantScopeError);
  await assert.rejects(() => Product.deleteMany({}).exec(), TenantScopeError);
  await assert.rejects(() => Product.aggregate([{ $match: {} }]).exec(), TenantScopeError);
  await assert.rejects(() => Product.bulkWrite([{ deleteMany: { filter: {} } }]), TenantScopeError);
  // Operators and strings are not a tenant scope.
  await assert.rejects(() => Product.find({ tenantId: { $exists: true } }).exec(), TenantScopeError);
  await assert.rejects(() => Product.find({ tenantId: { $in: [A, B] } }).exec(), TenantScopeError);
  await assert.rejects(() => Product.find({ tenantId: B.toString() }).exec(), TenantScopeError);
});

test("tenant A's repo cannot read or change tenant B's document", async () => {
  assert.equal(await repoA.findById(bId), null);
  assert.equal(await repoA.findOne({ _id: bId, tenantId: B }), null, "forged tenantId in filter is overwritten");
  assert.deepEqual((await repoA.find()).map((d) => d.name), ["a-item"]);
  assert.equal((await repoA.aggregate()).length, 1);
  assert.equal((await repoA.updateOne({ _id: bId }, { name: "hacked" })).matchedCount, 0);
  assert.equal((await repoA.deleteOne({ _id: bId })).deletedCount, 0);
  assert.equal((await repoB.findById(bId))?.name, "b-secret");
});

test("tenantId cannot be forged on create or moved by update", async () => {
  const forged = { name: "forged", tenantId: B } as { name: string };
  const created = await repoA.create(forged);
  assert.ok((created.get("tenantId") as Types.ObjectId).equals(A));
  await repoA.updateOne({ _id: aId }, { $set: { tenantId: B } });
  assert.equal(await repoB.findById(aId), null);
  assert.ok(await repoA.findById(aId));
});

test("crossTenant is the only way past the guard, and only inside its callback", async () => {
  const all = await crossTenant("test: list every shop's items", () => Product.find().sort({ name: 1 }).exec());
  assert.ok(all.length >= 2);
  await assert.rejects(() => Product.find().exec(), TenantScopeError, "guard is back after the callback");
  assert.throws(() => crossTenant("  ", async () => null), /needs a reason/);
});
