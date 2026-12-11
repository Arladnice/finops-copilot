import { z } from "zod";

const apiUrlSchema = z
  .string()
  .refine((val) => val.startsWith("/") || z.string().url().safeParse(val).success, {
    message: "API URL must be a valid absolute URL or a relative path starting with '/'",
  })
  .default("http://localhost:4000/api");

const clientEnvSchema = z.object({
  apiUrl: apiUrlSchema,
});

export function getClientEnv(rawApiUrl = process.env.NEXT_PUBLIC_API_URL) {
  return clientEnvSchema.parse({
    apiUrl: rawApiUrl && rawApiUrl.length > 0 ? rawApiUrl : undefined,
  });
}
