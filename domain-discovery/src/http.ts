export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** fetch com prazo. O runtime das Functions não tem AbortSignal.timeout em todas as versões, então o timer é manual. */
export async function fetchWithTimeout(fetchImpl: FetchLike, url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(`timeout após ${ms} ms`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * fetchWithTimeout que tenta de novo quando o servidor devolve 502/503/504. O crt.sh alterna 200 e 502
 * em segundos (o 502 volta em menos de 1 s), então uma espera curta costuma bastar.
 */
export async function fetchRetrying(fetchImpl: FetchLike, url: string, init: RequestInit, timeoutMs: number, retries = 2, delayMs = 1500): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchWithTimeout(fetchImpl, url, init, timeoutMs);
    if (![502, 503, 504].includes(res.status) || attempt >= retries) return res;
    await res.body?.cancel().catch(() => {});
    await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
  }
}

/** Promise.all com no máximo `limit` tarefas ao mesmo tempo, mantendo a ordem dos resultados. */
export async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
