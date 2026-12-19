/** JSON API client for `/api/studio/*`. */

export type ApiFn = <T = any>(path: string, body?: unknown) => Promise<T>;

/** Broadcast channel so signing out in one tab signs out all tabs. */
export const SESSION_CHANNEL = "agentreview-" + location.host;

export async function request<T = any>(
  path: string,
  body?: unknown,
  token?: string,
): Promise<T> {
  const res = await fetch("/api/studio/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "X-Pi-Studio": "1",
      ...(token ? { "X-Admin-Token": token } : {}),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && path !== "login") {
    window.dispatchEvent(new Event("session-ended"));
  }
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || "请求失败");
  return out as T;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
