import { AuthForm } from "@/components/auth-form";
import { getAuthPageInvite } from "@/lib/session";
import { loginAction } from "@/server/actions/auth-actions";

type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ searchParams }: LoginPageProps) {
  const clean = Object.keys(await searchParams).length === 0;
  return { title: "Logga in", robots: { index: clean, follow: clean } };
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { error, invite } = await searchParams;
  const inviteCode = await getAuthPageInvite(invite);

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-8">
      <AuthForm mode="login" action={loginAction} inviteCode={inviteCode} error={typeof error === "string" ? error : undefined} />
    </main>
  );
}
