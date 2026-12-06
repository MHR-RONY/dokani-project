// Demonstrates: one AppError class with a status and a typed code that the error handler turns into the response envelope.
// Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import type { ErrorCode, FieldError } from "@dokani/shared-types";

// Thrown by services and middleware; the error handler turns it into the failure envelope.
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: FieldError[];

  constructor(status: number, code: ErrorCode, message: string, details?: FieldError[]) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

export const notFound = (message = "Not found") => new AppError(404, "NOT_FOUND", message);
export const tenantNotFound = () => new AppError(404, "TENANT_NOT_FOUND", "Shop not found");
export const unauthenticated = (message = "Authentication required") =>
  new AppError(401, "UNAUTHENTICATED", message);

// MongoDB duplicate key, raised by unique indexes.
export function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 11000;
}
