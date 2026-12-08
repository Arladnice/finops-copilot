import { ApiError, forceRefreshAccessToken, getValidAccessToken } from "./http-client";
import { getClientEnv } from "../config/env";

export interface StreamSseOptions<TEvent> {
  path: string;
  signal: AbortSignal;
  parseEvent: (raw: unknown) => TEvent | null;
  onEvent: (event: TEvent) => void;
}

export async function streamSseEvents<TEvent>(options: StreamSseOptions<TEvent>): Promise<void> {
  const { apiUrl } = getClientEnv();
  const normalizedPath = options.path.startsWith("/") ? options.path : `/${options.path}`;
  const url = `${apiUrl}${normalizedPath}`;

  const connect = async (token: string | null) =>
    fetch(url, {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: options.signal,
    });

  let token = getValidAccessToken();
  let response = await connect(token);

  if (response.status === 401) {
    token = await forceRefreshAccessToken();
    if (token) {
      response = await connect(token);
    }
  }

  if (!response.ok) {
    throw new ApiError(response.status, `SSE stream failed with HTTP ${response.status}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new ApiError(500, "Response body stream is not available");
  }

  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done: isDone } = await reader.read();
      if (isDone) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const dataLines = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart());

        if (dataLines.length === 0) {
          continue;
        }

        const payloadRaw = dataLines.join("\n");
        try {
          const json: unknown = JSON.parse(payloadRaw);
          const parsed = options.parseEvent(json);
          if (parsed) {
            options.onEvent(parsed);
          }
        } catch {
          // Ignore non-JSON heartbeat comments/frames
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
