import { inDemo } from "./demo.ts";
// Small fetch wrapper: JSON in, JSON out, and the server's plain-language
// message on failure so screens can show it as is.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (inDemo) {
    const { sampleRequest } = await import("./sampleRequest.ts");
    return structuredClone(sampleRequest(path, init.body)) as T;
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? {} : { "content-type": "application/json" },
      body: init.body === undefined ? null : JSON.stringify(init.body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "offline", "Cannot reach EmploymentOS. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    throw new ApiError(res.status, data.error ?? "error", data.message ?? "Something went wrong. Try again.");
  }
  return data as T;
}

/** Send a file as raw bytes. The custom header is what the server's upload guard looks for. */
export async function uploadFile<T>(path: string, file: File): Promise<T> {
  let res: Response;
  if (inDemo) throw new ApiError(400, "demo", "File uploads are off in the demo.");
  try {
    res = await fetch(path, {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        "x-eos-upload": "1",
        "x-file-name": encodeURIComponent(file.name),
      },
      body: file,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "offline", "Cannot reach EmploymentOS. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? "error", data.message ?? "The upload did not work. Try again.");
  return data as T;
}

export interface Me {
  id: string;
  email: string;
  displayName: string | null;
}

export async function getMe(): Promise<Me | null> {
  return (await api<{ user: Me | null }>("/api/me")).user;
}
