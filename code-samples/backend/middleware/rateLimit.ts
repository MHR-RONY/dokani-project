// Demonstrates: one small rate limiter factory with a pluggable key, and its known limit written next to it.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { Request } from "express";
import { rateLimit } from "express-rate-limit";
import { AppError } from "../lib/errors.ts";

// Per IP (req.ip honors trust proxy "loopback"). Built inside createApp, so every app instance
// has its own counters.
// ponytail: in-memory store, one API process. Move to a Redis store if PM2 runs more than one.
// Pass `key` to count per something else (for example the parsed tenant id) instead of per IP.
export function limiter(limit: number, windowMs: number, key?: (req: Request) => string) {
  return rateLimit({
    windowMs,
    limit,
    ...(key ? { keyGenerator: (req: Request) => key(req) } : {}),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, "RATE_LIMITED", "Too many requests, try again later")),
  });
}
