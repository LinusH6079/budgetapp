// Both the demo data and the integration suites write to PostgreSQL. Reject
// remote and ambiguous targets before opening a Prisma connection.
export function localDatabaseName(connection: string | undefined) {
  if (!connection) return null;
  let url: URL;
  try {
    url = new URL(connection);
  } catch {
    return null;
  }
  const options = new Set(["schema", "connection_limit", "connect_timeout", "pool_timeout", "sslmode"]);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) ||
    [...url.searchParams.keys()].some((key) => !options.has(key))
  ) return null;
  return url.pathname.slice(1);
}
