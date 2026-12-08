import { z } from "zod";

const clientEnvSchema = z.object({
  apiUrl: z.string().url().default("http://localhost:4000/api"),
});

export function getClientEnv(rawApiUrl = process.env.NEXT_PUBLIC_API_URL) {
  return clientEnvSchema.parse({
    apiUrl: rawApiUrl && rawApiUrl.length > 0 ? rawApiUrl : undefined,
  });
}
