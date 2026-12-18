import { ApiError, forceRefreshAccessToken, getValidAccessToken } from "./http-client";
import { getClientEnv } from "../config/env";

export interface StreamSseOptions<TEvent> {
  path: string;
  signal: AbortSignal;
  parseEvent: (raw: unknown) => TEvent | null;
  onEvent: (event: TEvent) => void;
}

function dispatchSseFrame<TEvent>(
  frame: string,
  parseEvent: (raw: unknown) => TEvent | null,
  onEvent: (event: TEvent) => void,
): void {
  const dataLines = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart());

  if (dataLines.length === 0) {
    return;
  }

  const payloadRaw = dataLines.join("\n").trim();
  if (!payloadRaw) {
    return;
  }

  try {
    const json: unknown = JSON.parse(payloadRaw);
    const parsed = parseEvent(json);
    if (parsed) {
      onEvent(parsed);
    }
  } catch {
    // Ignore non-JSON heartbeat comments/frames
  }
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
    token = await forceRefreshAccessToken(token ?? undefined);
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
        buffer += decoder.decode();
        if (buffer.trim().length > 0) {
          const trailingFrames = buffer.split(/\r?\n\r?\n/);
          for (const frame of trailingFrames) {
            dispatchSseFrame(frame, options.parseEvent, options.onEvent);
          }
        }
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        dispatchSseFrame(frame, options.parseEvent, options.onEvent);
      }
    }
  } finally {
    reader.releaseLock();
  }
}
