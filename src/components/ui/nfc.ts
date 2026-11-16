import type { BadgeTone } from "./status";

// Tom visual de cada estado operacional da placa (o rótulo continua vindo de plateStatusLabel).
export function plateStatusTone(status: string): BadgeTone {
  return status === "ACTIVE" ? "live" : status === "PREPARED" ? "info" : "neutral";
}
