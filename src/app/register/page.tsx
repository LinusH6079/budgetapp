import { AuthForm } from "@/components/auth-form";
import { getAuthPageInvite } from "@/lib/session";
import { registerAction } from "@/server/actions/auth-actions";

export const metadata = { title: "Skapa konto" };

type RegisterPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const { error, invite } = await searchParams;
  const inviteCode = await getAuthPageInvite(invite);

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-8">
      <AuthForm mode="register" action={registerAction} inviteCode={inviteCode} error={typeof error === "string" ? error : undefined} />
    </main>
  );
}
