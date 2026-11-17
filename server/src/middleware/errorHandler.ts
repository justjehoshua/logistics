import type { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/AppError.js";

// Errors body-parser raises when the request body is not valid JSON.
function isInvalidJson(err: unknown): boolean {
  const e = err as any;
  return (
    e?.type === "entity.parse.failed" ||
    (err instanceof SyntaxError && e.status === 400 && "body" in e)
  );
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  // If a response is already partly sent, let Express finish it.
  if (res.headersSent) {
    return next(err);
  }

  // 1. Broken JSON from the client. Return BEFORE any logging:
  //    err.body holds the raw request text, which can contain a password.
  if (isInvalidJson(err)) {
    return res.status(400).json({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Request body is not valid JSON",
      },
    });
  }

  // 2. Deliberate application errors (same shape as before).
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
  }

  // 3. Anything unexpected: full detail stays in OUR logs only.
  console.error(err);
  return res.status(500).json({
    success: false,
    error: { code: "INTERNAL_ERROR", message: "Something went wrong" },
  });
}
