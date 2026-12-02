"use client";
import { useActionState } from "react";
import { login } from "@/app/actions";
import { button, card, input } from "@/components/ui";

export default function Login() {
  const [error, action, pending] = useActionState(login, "");
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form action={action} className={`${card} flex w-full max-w-sm flex-col gap-3 p-6`}>
        <h1 className="text-xl font-semibold">Dialer Login</h1>
        <input name="email" type="email" required placeholder="Email" className={input} />
        <input name="password" type="password" required placeholder="Password" className={input} />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={pending} className={button}>{pending ? "..." : "Login"}</button>
      </form>
    </main>
  );
}
