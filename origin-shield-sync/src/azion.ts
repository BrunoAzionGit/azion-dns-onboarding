// Busca a Network List do Origin Shield na API v3 da Azion.
import { normalizeList, type Cidr } from './ip.ts';
import { HttpError, type FetchLike } from './http.ts';

export type NetworkList = { id: number; name: string; cidrs: Cidr[]; invalid: string[] };

export async function fetchNetworkList(opts: {
  token: string;
  id: string;
  baseUrl: string;
  fetchImpl: FetchLike;
}): Promise<NetworkList> {
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/network_lists/${encodeURIComponent(opts.id)}`;
  const res = await opts.fetchImpl(url, {
    headers: { Accept: 'application/json; version=3', Authorization: `Token ${opts.token}` },
  });
  const body = await res.text();
  if (!res.ok) throw new HttpError('azion', res.status, `GET network_lists/${opts.id} → ${res.status}: ${body.slice(0, 300)}`);

  const data = JSON.parse(body);
  const list = data.results ?? data.data ?? data;
  // items_values costuma vir como array; algumas contas devolvem string separada por quebra de linha.
  const raw = list.items_values ?? list.items ?? list.ip_list;
  const values: string[] = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split(/[\s,;]+/) : [];
  if (!values.length && raw === undefined) {
    throw new HttpError('azion', 502, `Network List ${opts.id} sem o campo items_values`);
  }
  return { id: Number(list.id ?? opts.id), name: String(list.name ?? ''), ...normalizeList(values) };
}
