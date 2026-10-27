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
