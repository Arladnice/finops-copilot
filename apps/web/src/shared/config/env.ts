import { z } from "zod";

const apiUrlSchema = z
  .string()
  .trim()
  .transform((val) => (val.length > 1 ? val.replace(/\/+$/, "") : val))
  .refine((val) => val.startsWith("/") || z.string().url().safeParse(val).success, {
    message: "API URL must be a valid absolute URL or a relative path starting with '/'",
  })
  .default("http://localhost:4000/api");

const clientEnvSchema = z.object({
  apiUrl: apiUrlSchema,
});

export function getClientEnv(rawApiUrl = process.env.NEXT_PUBLIC_API_URL) {
  const trimmed = rawApiUrl?.trim();
  return clientEnvSchema.parse({
    apiUrl: trimmed && trimmed.length > 0 ? trimmed : undefined,
  });
}
