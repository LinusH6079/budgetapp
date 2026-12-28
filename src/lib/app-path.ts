const LOCAL_ORIGIN = "http://localhost";

// Form fields are untrusted even when the form was originally rendered here.
export function safeAppPath(value: unknown, fallback = "/app") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\r\n\t]/.test(value)) {
    return fallback;
  }

  const url = new URL(value, LOCAL_ORIGIN);
  if (url.origin !== LOCAL_ORIGIN || !/^\/app(?:\/|$)/.test(url.pathname)) {
    return fallback;
  }

  return url.pathname + url.search;
}

export function messagePath(returnTo: string, type: "error" | "notice", message: string) {
  const isAuth = /^\/(login|register)(?:\?|$)/.test(returnTo);
  const url = new URL(isAuth ? returnTo : safeAppPath(returnTo), LOCAL_ORIGIN);
  url.searchParams.delete("error");
  url.searchParams.delete("notice");
  url.searchParams.set(type, message);
  return url.pathname + url.search;
}
