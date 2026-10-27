// Domínios relacionados: outros domínios registráveis que provavelmente são da mesma empresa.
//   1. Organização (O=) dos certificados OV/EV do domínio → busca no crt.sh por essa organização.
//      O nome foi validado pela CA, então é o sinal mais forte (confiança alta).
//   2. SANs dos certificados do domínio que citam outros domínios (média; certificados com muitos
//      domínios diferentes são de plataforma multi-tenant e são ignorados).
//   3. SecurityTrails "associated domains", se SECURITYTRAILS_API_KEY estiver definida (média).
//   4. RDAP: titular e CNPJ do .br confirmam (mesmo CNPJ raiz → alta) ou contradizem (outro titular → baixa).
// A expansão recursiva fica com o SE: o painel oferece "Relacionados" em cada candidato.
import { fetchRetrying, fetchWithTimeout, mapPool, type FetchLike } from './http.ts';
import { pemToDer, subjectOrganizations } from './x509.ts';

export type Confidence = 'alta' | 'média' | 'baixa';
export type SourceType = 'cert-org' | 'san' | 'securitytrails';
export interface Owner { name: string | null; cnpj: string | null; cnpjRoot: string | null; kind: 'pj' | 'pf' | null }
export interface Candidate {
  domain: string;
  confidence: Confidence;
  sources: Array<{ type: SourceType; detail: string }>;
  /** Hostnames vistos nos certificados (amostra). */
  hosts: string[];
  rdap: (Owner & { sameOwner: boolean | null; error?: string }) | null;
  notes: string[];
}
export interface SourceStatus { source: string; ok: boolean; found: number; error?: string; ms: number }

// Sufixos com dois rótulos mais comuns nos prospects (sem a Public Suffix List inteira no bundle).
// Categorias do .br: https://registro.br/dominio/categorias/
const BR = 'adm adv agr am app arq art ato b bio blog bmd cim cng cnt com coop cri def dev ecn eco edu emp enf eng esp etc eti far flog fm fnd fot fst g12 geo ggf gov ia imb ind inf jor jus leg lel log mat med mil mp mus net nom not ntr odo ong org ppg pro psc psi qsl radio rec seg slg srv taxi tec teo tmp trd tur tv vet vlog wiki zlg';
const MULTI_SUFFIX = new Set([
  ...BR.split(' ').map((c) => `${c}.br`),
  'com.ar', 'com.mx', 'com.co', 'com.pe', 'com.uy', 'com.py', 'com.bo', 'com.ec', 'com.ve', 'cl.cl', 'gob.mx', 'gob.ar', 'gov.co',
  'co.uk', 'org.uk', 'com.au', 'net.au', 'co.jp', 'co.nz', 'co.za', 'com.cn', 'com.hk', 'com.sg', 'com.tr', 'com.es', 'com.pt', 'co.in', 'co.il',
]);

/** "a.b.loja.com.br" → "loja.com.br". Devolve null para nomes que não têm domínio registrável. */
export function registrableDomain(host: string): string | null {
  const parts = host.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '').split('.');
  if (parts.length < 2 || parts.some((p) => !/^[a-z0-9-]+$/.test(p))) return null;
  const two = parts.slice(-2).join('.');
  if (MULTI_SUFFIX.has(two)) return parts.length >= 3 ? parts.slice(-3).join('.') : null;
  return two;
}

// ---------- RDAP ----------

const REDACTED = /redacted|privacy|withheld|data protected|not disclosed|contact privacy|proxy/i;

type Vcard = [string, Record<string, unknown>, string, unknown][];
interface RdapEntity { roles?: string[]; vcardArray?: [string, Vcard]; publicIds?: Array<{ type: string; identifier: string }>; entities?: RdapEntity[] }

const vcardValue = (e: RdapEntity, key: string) => {
  const v = e.vcardArray?.[1]?.find((f) => f[0] === key)?.[3];
  return typeof v === 'string' && v.trim() && !REDACTED.test(v) ? v.trim() : null;
};
const digits = (s: string) => s.replace(/\D/g, '');

export function parseRdapOwner(body: { entities?: RdapEntity[] }): Owner {
  const all: RdapEntity[] = [];
  const walk = (list?: RdapEntity[]) => list?.forEach((e) => { all.push(e); walk(e.entities); });
  walk(body.entities);
  const reg = all.find((e) => e.roles?.includes('registrant'));
  if (!reg) return { name: null, cnpj: null, cnpjRoot: null, kind: null };
  const cnpjId = reg.publicIds?.find((p) => p.type.toLowerCase() === 'cnpj');
  const cpf = reg.publicIds?.some((p) => p.type.toLowerCase() === 'cpf');
  const cnpj = cnpjId ? digits(cnpjId.identifier) : null;
  return {
    // Pessoa física: não expõe nome nem CPF, só o fato.
    name: cpf ? null : (vcardValue(reg, 'org') ?? vcardValue(reg, 'fn')),
    cnpj: cnpj && cnpj.length === 14 ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}` : null,
    cnpjRoot: cnpj && cnpj.length === 14 ? cnpj.slice(0, 8) : null,
    kind: cnpj ? 'pj' : cpf ? 'pf' : null,
  };
}

export const rdapUrl = (domain: string) =>
  domain.endsWith('.br') ? `https://rdap.registro.br/domain/${domain}` : `https://rdap.org/domain/${domain}`;

export async function lookupOwner(domain: string, fetchImpl: FetchLike, timeoutMs = 8000): Promise<Owner & { error?: string }> {
  try {
    // rdap.org responde 403 ao User-Agent padrão do fetch; com um próprio, redireciona para o registro (Verisign etc.).
    const headers = { Accept: 'application/rdap+json, application/json', 'User-Agent': 'AzionDomainDiscovery/0.1 (+https://www.azion.com)' };
    const res = await fetchWithTimeout(fetchImpl, rdapUrl(domain), { headers }, timeoutMs);
    if (res.status === 404) return { name: null, cnpj: null, cnpjRoot: null, kind: null, error: 'não registrado' };
    if (res.status === 429) throw new Error('limite de consultas do RDAP (HTTP 429)');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseRdapOwner(await res.json());
  } catch (e) {
    return { name: null, cnpj: null, cnpjRoot: null, kind: null, error: (e as Error).message };
  }
}

const normName = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\b(s\.?\/?a\.?|ltda\.?|me|epp|eireli|inc\.?|llc|corp\.?|ltd\.?)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** true = mesmo dono, false = outro dono, null = não dá para dizer. CNPJ raiz vale mais que o nome. */
export function sameOwner(seed: Owner, other: Owner): boolean | null {
  if (seed.cnpjRoot && other.cnpjRoot) return seed.cnpjRoot === other.cnpjRoot;
  if (seed.name && other.name) return normName(seed.name) === normName(other.name) ? true : null;
  return null;
}

// ---------- Confiança ----------

export function confidenceOf(c: Pick<Candidate, 'sources' | 'rdap'>): { confidence: Confidence; notes: string[] } {
  const notes: string[] = [];
  const types = new Set(c.sources.map((s) => s.type));
  let confidence: Confidence = types.has('cert-org') || types.size >= 2 ? 'alta' : 'média';
  if (types.has('cert-org')) notes.push('mesma organização validada pela CA no certificado');
  if (types.size >= 2 && !types.has('cert-org')) notes.push('encontrado por fontes independentes');
  if (c.rdap?.sameOwner === true) {
    confidence = 'alta';
    notes.push(c.rdap.cnpjRoot ? 'RDAP: mesmo CNPJ raiz' : 'RDAP: mesmo titular');
  } else if (c.rdap?.sameOwner === false && types.has('cert-org')) {
    // A CA validou que o certificado é da organização: quem opera o site é o grupo, mesmo com outro CNPJ.
    notes.push(`RDAP: registrado por outro CNPJ${c.rdap.name ? ` (${c.rdap.name})` : ''}; provável subsidiária, marca adquirida ou site operado pelo grupo`);
  } else if (c.rdap?.sameOwner === false) {
    confidence = 'baixa';
    notes.push(`RDAP: outro titular${c.rdap.name ? ` (${c.rdap.name})` : ''}; pode ser parceiro, franquia ou agência`);
  }
  return { confidence, notes };
}

const RANK: Record<Confidence, number> = { alta: 0, média: 1, baixa: 2 };
export const sortCandidates = (list: Candidate[]) =>
  list.sort((a, b) => RANK[a.confidence] - RANK[b.confidence] || b.sources.length - a.sources.length || b.hosts.length - a.hosts.length || a.domain.localeCompare(b.domain));

// ---------- Fontes ----------

export interface CrtRow { id: number; issuer_name: string; common_name?: string; name_value?: string; not_before?: string }

// Emissores só DV: não têm O no subject, não adianta baixar o certificado.
const DV_ONLY = /Let's Encrypt|Google Trust Services|Amazon|ZeroSSL|cPanel|Cloudflare|Encryption Everywhere|Microsoft Azure RSA TLS|Microsoft Azure ECC TLS|GoGetSSL|R3$|E[1-9]$/i;
const MAX_SAN_DOMAINS = 15;

export interface CertHints { ovIds: number[]; sans: Array<{ host: string; certId: number }> }

/** Dos certificados que citam o domínio: os OV/EV mais recentes (para ler o O=) e os SANs de outros domínios. */
export function certHints(rows: CrtRow[], domain: string): CertHints {
  const sans: CertHints['sans'] = [];
  for (const r of rows) {
    const names = (r.name_value ?? '').split('\n').filter(Boolean);
    const others = new Set(names.map(registrableDomain).filter((d) => d && d !== domain));
    // Muitos domínios diferentes no mesmo certificado = plataforma multi-tenant, não o mesmo dono.
    if (others.size === 0 || others.size > MAX_SAN_DOMAINS) continue;
    for (const h of names) if (registrableDomain(h) !== domain && sans.length < 300) sans.push({ host: h, certId: r.id });
  }
  const mentionsApex = (r: CrtRow) => (r.name_value ?? '').split('\n').some((n) => n === domain || n === `*.${domain}` || n === `www.${domain}`);
  const ovIds = rows
    .filter((r) => !DV_ONLY.test(r.issuer_name) && mentionsApex(r))
    .sort((a, b) => (b.not_before ?? '').localeCompare(a.not_before ?? ''))
    .slice(0, 3)
    .map((r) => r.id);
  return { ovIds, sans };
}

async function crtJson(url: string, fetchImpl: FetchLike, timeoutMs: number): Promise<CrtRow[]> {
  const res = await fetchRetrying(fetchImpl, url, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}${res.status >= 500 ? ' (crt.sh instável; tente de novo em alguns segundos)' : ''}`);
  return (await res.json()) as CrtRow[];
}

export interface RelatedDeps { fetchImpl: FetchLike; securityTrailsKey?: string; timeoutMs?: number; maxCandidates?: number }

export interface RelatedReport {
  domain: string;
  owner: Owner & { error?: string };
  organizations: string[];
  candidates: Candidate[];
  sources: SourceStatus[];
  truncated: boolean;
}

export async function findRelated(domain: string, opts: { org?: string; hints?: CertHints }, deps: RelatedDeps): Promise<RelatedReport> {
  const timeoutMs = deps.timeoutMs ?? 25000;
  const sources: SourceStatus[] = [];
  const found = new Map<string, Candidate>();
  const add = (host: string, type: SourceType, detail: string) => {
    const d = registrableDomain(host);
    if (!d || d === domain) return;
    let c = found.get(d);
    if (!c) found.set(d, (c = { domain: d, confidence: 'média', sources: [], hosts: [], rdap: null, notes: [] }));
    if (!c.sources.some((s) => s.type === type)) c.sources.push({ type, detail });
    const h = host.replace(/^\*\./, '').toLowerCase();
    if (c.hosts.length < 5 && !c.hosts.includes(h)) c.hosts.push(h);
  };
  const timed = async (source: string, fn: () => Promise<number>) => {
    const t0 = Date.now();
    try {
      const n = await fn();
      sources.push({ source, ok: true, found: n, ms: Date.now() - t0 });
    } catch (e) {
      sources.push({ source, ok: false, found: 0, error: (e as Error).message, ms: Date.now() - t0 });
    }
  };

  // Certificados do próprio domínio: SANs e organização dos OV/EV. O titular via RDAP corre em paralelo.
  const organizations: string[] = [];
  const ownerP = lookupOwner(domain, deps.fetchImpl);
  // O /discover já baixou esses certificados: com as dicas dele, o crt.sh (lento) não é consultado de novo.
  await timed(opts.hints ? 'certificados do domínio (do discovery)' : 'certificados do domínio', async () => {
    const hints = opts.hints ?? certHints(await crtJson(`https://crt.sh/?q=${encodeURIComponent(domain)}&output=json&exclude=expired`, deps.fetchImpl, timeoutMs), domain);
    for (const s of hints.sans) add(s.host, 'san', `certificado #${s.certId} junto com ${domain}`);
    const n = hints.sans.length;
    if (opts.org) return n;
    // O download do PEM no crt.sh às vezes leva dezenas de segundos: vale o primeiro OV que responder com O=.
    const orgsOf = async (id: number) => {
      const res = await fetchRetrying(deps.fetchImpl, `https://crt.sh/?d=${id}`, {}, timeoutMs);
      const pem = res.ok ? await res.text() : '';
      const orgs = pem.includes('BEGIN CERTIFICATE') ? subjectOrganizations(pemToDer(pem)) : [];
      if (!orgs.length) throw new Error(`certificado #${id} sem O=`);
      return orgs;
    };
    if (hints.ovIds.length) {
      const orgs = await Promise.any(hints.ovIds.slice(0, 3).map(orgsOf)).catch(() => [] as string[]);
      for (const o of orgs) if (!organizations.some((x) => x.toLowerCase() === o.toLowerCase())) organizations.push(o);
    }
    return n;
  });

  const owner = await ownerP;
  if (opts.org?.trim()) organizations.splice(0, organizations.length, opts.org.trim());
  // Sem certificado OV, tenta o nome do titular no RDAP (às vezes é o mesmo O= dos certificados de outros domínios).
  else if (!organizations.length && owner.kind === 'pj' && owner.name) organizations.push(owner.name);

  await Promise.all([
    ...organizations.slice(0, 2).map((org) =>
      timed(`crt.sh O="${org}"`, async () => {
        const rows = await crtJson(`https://crt.sh/?O=${encodeURIComponent(org)}&output=json&exclude=expired`, deps.fetchImpl, timeoutMs);
        for (const r of rows) if (r.common_name) add(r.common_name, 'cert-org', `O=${org}`);
        return rows.length;
      })),
    deps.securityTrailsKey
      ? timed('securitytrails', async () => {
          const res = await fetchWithTimeout(deps.fetchImpl, `https://api.securitytrails.com/v1/domain/${encodeURIComponent(domain)}/associated`,
            { headers: { APIKEY: deps.securityTrailsKey!, Accept: 'application/json' } }, timeoutMs);
          if (res.status === 403) throw new Error('o plano da chave não inclui domínios associados (HTTP 403)');
          if (res.status === 429) throw new Error('limite de consultas (HTTP 429)');
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = (await res.json()) as { records?: Array<{ hostname: string; computed?: { company_name?: string } }> };
          for (const r of body.records ?? []) add(r.hostname, 'securitytrails', r.computed?.company_name ? `empresa: ${r.computed.company_name}` : 'domínio associado');
          return body.records?.length ?? 0;
        })
      : Promise.resolve(sources.push({ source: 'securitytrails', ok: false, found: 0, error: 'sem chave (informe no login do painel)', ms: 0 })),
  ]);

  const max = deps.maxCandidates ?? 300;
  const all = sortCandidates([...found.values()].map((c) => ({ ...c, ...confidenceOf(c) })));
  return { domain, owner, organizations, candidates: all.slice(0, max), sources, truncated: all.length > max };
}

/** Confirma candidatos pelo RDAP, contra o titular do domínio de origem. */
export async function confirmByRdap(seed: Owner, candidates: Candidate[], fetchImpl: FetchLike): Promise<Candidate[]> {
  let blocked = '';
  return mapPool(candidates, 2, async (c) => {
    if (blocked) return { ...c, rdap: { name: null, cnpj: null, cnpjRoot: null, kind: null, sameOwner: null, error: blocked } };
    const owner = await lookupOwner(c.domain, fetchImpl);
    if (owner.error?.includes('429')) blocked = owner.error;
    const rdap = { ...owner, sameOwner: owner.error ? null : sameOwner(seed, owner) };
    // Pessoa física: o nome não é exposto; vale só a comparação.
    return { ...c, rdap, ...confidenceOf({ sources: c.sources, rdap }) };
  });
}
