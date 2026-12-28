import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

export function isRetryableTransactionError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : "";
  if (code === "P2034" || code === "P2028") return true;
  return error instanceof Error && (
    error.message.includes("Transaction already closed") || error.message.includes("expired transaction")
  );
}

// Only retry operations entirely contained in the transaction. Re-read all
// membership, lock and payment state on each attempt.
export async function runSerializable<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { maxWait?: number; timeout?: number } = { maxWait: 10_000, timeout: 30_000 },
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(operation, {
        ...options,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (!isRetryableTransactionError(error) || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
}
