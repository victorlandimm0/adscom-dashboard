"use client";

import { useActionState } from "react";
import { buttonClass } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/components/ui/field";
import { login } from "./actions";

export function LoginForm() {
  const [message, action, pending] = useActionState(login, "");
  return (
    <form action={action} className="mt-10 space-y-5">
      <div>
        <label htmlFor="email" className={labelClass}>E-mail</label>
        <input id="email" name="email" type="email" autoComplete="username" required maxLength={254}
          className={`${fieldClass} mt-2 py-3 text-body sm:text-aux`} />
      </div>
      <div>
        <label htmlFor="password" className={labelClass}>Senha</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={4096}
          className={`${fieldClass} mt-2 py-3 text-body sm:text-aux`} />
      </div>
      <p role="status" aria-live="polite" className="min-h-5 text-aux font-medium text-danger-700">{message}</p>
      <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass({ size: "lg", className: "w-full" })}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}
