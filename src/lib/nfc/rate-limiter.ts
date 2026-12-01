// Limitador de taxa em memoria (balde de fichas por chave). Por processo: complemento, nao substituto, do limite na
// borda (pendente para producao). Mapa podado para nao crescer sem limite.
export function createRateLimiter(options: { capacity: number; refillPerSecond: number; maxKeys?: number }) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const maxKeys = options.maxKeys ?? 10_000;
  return (key: string, now = Date.now()): { allowed: boolean; retryAfter: number } => {
    let bucket = buckets.get(key);
    if (!bucket) {
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value as string);
      bucket = { tokens: options.capacity, at: now };
      buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(options.capacity, bucket.tokens + ((now - bucket.at) / 1000) * options.refillPerSecond);
    bucket.at = now;
    if (bucket.tokens >= 1) { bucket.tokens -= 1; return { allowed: true, retryAfter: 0 }; }
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((1 - bucket.tokens) / options.refillPerSecond)) };
  };
}
