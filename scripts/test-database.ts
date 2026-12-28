import { localDatabaseName } from "./local-database";

// Call this before importing Prisma or any service which instantiates it.
// Never infer a test target from the normal application DATABASE_URL.
export function requireLocalTestDatabase() {
  const connection = process.env.BUDGETKOMPIS_TEST_DATABASE_URL;
  if (!connection) throw new Error("Set BUDGETKOMPIS_TEST_DATABASE_URL to a local test database.");
  if (!/^[a-z_0-9]+_test$/.test(localDatabaseName(connection) ?? "")) {
    throw new Error("Refusing to run outside a local PostgreSQL database ending in _test.");
  }
  process.env.DATABASE_URL = connection;
}
