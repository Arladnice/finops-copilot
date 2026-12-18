import { type NextFunction, type Request, type Response } from "express";

export interface SecurityHeadersOptions {
  isProduction?: boolean;
}

export const BASELINE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

export const HSTS_HEADER_VALUE = "max-age=31536000; includeSubDomains";

export function createSecurityHeadersMiddleware(options: SecurityHeadersOptions = {}) {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === "production";

  return (_req: Request, res: Response, next: NextFunction): void => {
    for (const [header, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
      res.setHeader(header, value);
    }

    if (isProduction) {
      res.setHeader("Strict-Transport-Security", HSTS_HEADER_VALUE);
    }

    next();
  };
}
