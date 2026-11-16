// Junta classes condicionais sem dependência externa.
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

// Foco visível único do sistema: anel azul com afastamento, só na navegação por teclado.
export const focusRing = "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-500";
