import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { AccessError } from "@/server/services/access";
import { exportHouseholdDataForUser } from "@/server/services/import-export";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
}

export async function GET() {
  const session = await auth();

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
  }

  try {
    const data = await exportHouseholdDataForUser(session.user.id);
    const fileName = `${slugify(data.householdName) || "budgetkompis"}-backup.json`;

    return NextResponse.json(data, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    const missingHousehold = error instanceof AccessError;
    return NextResponse.json(
      { error: missingHousehold ? error.message : "Exporten misslyckades. Försök igen om en stund." },
      { status: missingHousehold ? 404 : 500, headers: privateHeaders },
    );
  }
}
