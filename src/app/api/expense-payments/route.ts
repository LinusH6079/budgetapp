import { getCurrentUser } from "@/lib/session";
import { toggleExpensePaidSchema } from "@/lib/validations";
import { actionError } from "@/server/services/access";
import { paymentReceipt, updateUnlinkedPayment } from "@/server/services/expenses";

const headers = { "Cache-Control": "private, no-store" };
const maxBytes = 16_384;

function failure(status: number, message: string) {
  return Response.json({ ok: false, message }, { status, headers });
}

// Content-Length is optional on streamed requests. Enforce the limit on
// actual bytes before decoding any JSON, including split UTF-8 characters.
async function readPayment(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > maxBytes) {
        await reader.cancel();
        return failure(413, "Betalmarkeringen är för stor.");
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

// This endpoint only commits reviewed, independent rows. The guarded database
// statement still checks membership, lock, versions and all relationships.
export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const host = request.headers.get("host");
  if (
    !host || request.headers.get("origin") !== `${new URL(request.url).protocol}//${host}` ||
    (site && site !== "same-origin") || request.headers.get("x-budgetkompis") !== "payment"
  ) {
    return failure(403, "Öppna Budgetkompis igen och försök på nytt.");
  }
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return failure(415, "Ogiltig betalmarkering.");
  }
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return failure(413, "Betalmarkeringen är för stor.");
  }
  const user = await getCurrentUser();
  if (!user?.id) return failure(401, "Logga in igen och kontrollera betalstatusen.");

  const payload = await readPayment(request);
  if (payload instanceof Response) return payload;
  const parsed = toggleExpensePaidSchema.safeParse(payload);
  if (!parsed.success || !parsed.data.snapshot) return failure(400, "Ogiltig betalmarkering.");

  try {
    const saved = await updateUnlinkedPayment({ ...parsed.data, actorUserId: user.id });
    // No match means no write. Let the original server action validate the
    // current state and refresh all affected fields in a single response.
    if (!saved) return new Response(null, { status: 204, headers });
    return Response.json(paymentReceipt(saved, true, false), { headers });
  } catch (error) {
    return failure(409, actionError(error, "Kunde inte ändra betalstatus. Kontrollera posten."));
  }
}
