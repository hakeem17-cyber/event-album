import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hostEmails } from "@/lib/supabase/config";

// The sign-in link in the email lands here. The link carries a one-time token that works in
// any browser. Signing in takes a button press, so an email scanner that only opens the
// link cannot use the token up.
async function confirm(formData: FormData) {
  "use server";
  const token_hash = String(formData.get("token_hash") ?? "");
  if (!token_hash) redirect("/host/login?m=expired");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash, type: "email" });
  if (error || !data.user) redirect("/host/login?m=expired");
  if (!hostEmails().includes((data.user.email ?? "").toLowerCase())) {
    await supabase.auth.signOut();
    redirect("/host/login?m=denied");
  }
  redirect("/host");
}

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token_hash?: string }> }) {
  const { token_hash } = await searchParams;
  if (!token_hash) redirect("/host/login?m=expired");
  return (
    <main className="page center">
      <div className="oval">ea</div>
      <h1 className="caps h1">Host sign-in</h1>
      <form className="form narrow" action={confirm} style={{ width: "100%" }}>
        <input type="hidden" name="token_hash" value={token_hash} />
        <button className="btn btn-solid" type="submit">Finish signing in</button>
      </form>
    </main>
  );
}
