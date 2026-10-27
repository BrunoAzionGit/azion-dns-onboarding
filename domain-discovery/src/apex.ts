// Visão do domínio raiz: quem é o DNS autoritativo, o e-mail, o SPF, os SaaS verificados no TXT,
// as CAs autorizadas no CAA e se há DNSSEC. Serve de contexto para a conversa com o prospect.
import { dataOf, type Resolve } from './dns.ts';
import { DNS_ONLY, MAIL_PROVIDERS, PROVIDERS, TXT_VERIFICATIONS, endsWithAny, findBy } from './fingerprints.ts';

export interface ApexReport {
  domain: string;
  ns: string[];
  dnsProvider: string | null;
  dnsOnAzion: boolean;
  mx: string[];
  mailProvider: string | null;
  spfIncludes: string[];
  saas: string[];
  caa: string[];
  dnssec: boolean;
  errors: string[];
}

export function dnsProviderOf(ns: string[]): string | null {
  for (const n of ns) {
    const edge = PROVIDERS.find((p) => endsWithAny(n, p.ns));
    if (edge) return edge.id === 'akamai' ? 'Akamai Edge DNS' : edge.name;
    const only = findBy(DNS_ONLY, 'ns', n);
    if (only) return only.name;
  }
  return ns.length ? `Outro (${ns[0].split('.').slice(-2).join('.')})` : null;
}

// Alguns resolvers devolvem CAA no formato genérico da RFC 3597 ("\# 22 00 05 69 73 73 75 65 …").
export function caaText(data: string): string {
  const generic = data.match(/^\\#\s+\d+\s+([0-9a-f\s]+)$/i);
  if (!generic) return data.replace(/^\d+\s+/, '').replace(/"/g, '');
  const bytes = generic[1].trim().split(/\s+/).join('').match(/../g)!.map((h) => parseInt(h, 16));
  const tagLen = bytes[1];
  const ascii = (b: number[]) => String.fromCharCode(...b);
  return `${ascii(bytes.slice(2, 2 + tagLen))} ${ascii(bytes.slice(2 + tagLen))}`;
}

export async function inspectApex(domain: string, resolve: Resolve): Promise<ApexReport> {
  const [ns, mx, txt, caa, ds] = await Promise.all(['NS', 'MX', 'TXT', 'CAA', 'DS'].map((t) => resolve(domain, t as 'NS')));
  const errors = [ns, mx, txt].filter((a) => a.status === -1).map((a) => a.error ?? 'DoH indisponível');

  const nsNames = dataOf(ns, 'NS').sort();
  // MX vem como "10 aspmx.l.google.com": fica só o host, na ordem de prioridade.
  const mxHosts = dataOf(mx, 'MX')
    .map((d) => d.split(/\s+/))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map((p) => p[p.length - 1])
    .filter((h) => h && h !== '.');
  const txts = dataOf(txt, 'TXT');
  const spf = txts.find((t) => /^v=spf1\b/i.test(t)) ?? '';
  const saas = new Set<string>();
  for (const t of txts) for (const [re, name] of TXT_VERIFICATIONS) if (re.test(t)) saas.add(name);

  const dnsProvider = dnsProviderOf(nsNames);
  return {
    domain,
    ns: nsNames,
    dnsProvider,
    dnsOnAzion: dnsProvider === 'Azion',
    mx: mxHosts,
    mailProvider: mxHosts.map((h) => findBy(MAIL_PROVIDERS, 'mx', h)?.name).find(Boolean) ?? (mxHosts.length ? 'Outro' : null),
    spfIncludes: [...spf.matchAll(/\binclude:(\S+)/gi)].map((m) => m[1].toLowerCase()),
    saas: [...saas].sort(),
    // CAA: '0 issue "letsencrypt.org"' → "issue letsencrypt.org"
    caa: dataOf(caa, 'CAA').map(caaText),
    dnssec: dataOf(ds, 'DS').length > 0,
    errors,
  };
}
