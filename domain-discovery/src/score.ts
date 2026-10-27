// Pontuação 0–100 de "quão bom alvo de migração para a Azion é este host", com os motivos.
// A ideia é ordenar a lista para o SE, não prever fechamento: os pesos são simples e explicáveis.
import { classifyLabel } from './subdomains.ts';
import type { HttpInfo } from './probe.ts';
import type { Provider } from './fingerprints.ts';
import { isSouthAmerica, type ServiceMatch } from './services.ts';
import type { Takeover } from './takeover.ts';

export type Category = 'takeover' | 'azion' | 'competitor' | 'no-cdn' | 'saas' | 'dns-only' | 'internal' | 'dead';

export const CATEGORY_LABEL: Record<Category, string> = {
  takeover: 'Risco de takeover',
  azion: 'Já na Azion',
  competitor: 'CDN concorrente',
  'no-cdn': 'Sem CDN',
  saas: 'SaaS',
  'dns-only': 'Sem HTTP',
  internal: 'IP interno',
  dead: 'Não resolve',
};

export interface ScoreInput {
  host: string;
  domain: string;
  resolves: boolean;
  internal: boolean;
  http: HttpInfo | null;
  edge: Provider | null;
  platform: Provider | null;
  waf: string[];
  service?: ServiceMatch | null;
  takeover?: Takeover | null;
}

const BASE: Record<Category, number> = { takeover: 30, azion: 0, competitor: 45, 'no-cdn': 50, saas: 15, 'dns-only': 5, internal: 0, dead: 0 };

export function categorize(i: ScoreInput): Category {
  if (i.takeover) return 'takeover';
  if (!i.resolves) return 'dead';
  if (i.internal) return 'internal';
  if (i.edge?.kind === 'azion') return 'azion';
  if (i.edge) return 'competitor';
  if (!i.http) return 'dns-only';
  if (i.platform?.kind === 'saas') return 'saas';
  return 'no-cdn';
}

export function pitchFor(category: Category, i: ScoreInput): string {
  const edge = i.edge?.name ?? '';
  const origin = i.service ? `${i.service.name}${i.service.region ? ` em ${i.service.region}` : ''}` : (i.platform?.name ?? '');
  switch (category) {
    case 'takeover':
      return `CNAME órfão (${i.takeover!.service}): outra conta pode criar o recurso e servir conteúdo neste host. Achado de segurança para abrir a conversa (higiene de DNS, Edge DNS, Firewall); não tente explorar.`;
    case 'azion':
      return 'Já entregue pela Azion: oportunidade de expansão (Firewall, Functions, Observe).';
    case 'competitor':
      if (i.edge?.sunset) return `${edge}: ${i.edge.sunset}. Migração obrigatória, conversa urgente.`;
      if (i.edge?.id === 'cloudflare') return 'Cloudflare na frente: propor Applications + Firewall e o guia de migração Cloudflare → Azion.';
      if (i.edge?.id === 'akamai') return 'Akamai na frente: comparar TCO e prazo de mudança; mapear properties e regras do Property Manager.';
      if (i.edge?.id === 'cloudfront') return 'CloudFront na frente: mostrar ganho de latência no Brasil/LatAm e custo de egress da AWS.';
      return `${edge} na frente: substituição da CDN com POC lado a lado.`;
    case 'no-cdn':
      return `Origem exposta${origin ? ` (${i.platform && i.service ? `${i.platform.name} ` : ''}${origin})` : ''}: greenfield para Applications com cache, Origin Shield e WAF.`;
    case 'saas':
      return `Servido por ${i.platform?.name}: a plataforma já tem CDN; avaliar só se houver customizações ou domínio próprio na frente.`;
    case 'dns-only':
      return 'Resolve mas não responde HTTP/HTTPS: pode ser serviço não-web (VPN, mail, API privada).';
    case 'internal':
      return 'Aponta para IP privado: vazamento de DNS interno, fora de escopo de entrega.';
    default:
      return 'Não resolve mais: registro antigo de certificado.';
  }
}

export function scoreHost(i: ScoreInput): { category: Category; score: number; reasons: string[]; pitch: string } {
  const category = categorize(i);
  const reasons: string[] = [];
  let score = BASE[category];
  const add = (n: number, why: string) => {
    score += n;
    reasons.push(`${n > 0 ? '+' : ''}${n} ${why}`);
  };
  reasons.push(`${score} ${CATEGORY_LABEL[category].toLowerCase()}`);

  if (category === 'takeover') {
    add(i.takeover!.confidence === 'alta' ? 20 : 0, `confiança ${i.takeover!.confidence}: ${i.takeover!.reason}`);
    if (classifyLabel(i.host, i.domain).highValue) add(10, 'host de produção/receita');
  }

  if (category === 'competitor' || category === 'no-cdn' || category === 'saas') {
    if (i.edge?.sunset) add(20, 'provedor descontinuado');
    const label = classifyLabel(i.host, i.domain);
    if (label.highValue) add(15, 'host de produção/receita');
    else if (label.delivery) add(10, 'host de entrega de conteúdo');
    if (label.nonProd) add(-25, 'ambiente não produtivo');
    if (category !== 'saas' && i.waf.length === 0) add(10, 'sem WAF visível');
    if (i.http && i.http.url.startsWith('http:')) add(5, 'sem HTTPS');
    else if (i.http && !i.http.hsts && !(i.http.status >= 300 && i.http.status < 400)) add(3, 'sem HSTS');
    if (i.http && i.http.status >= 500) add(5, `origem respondeu ${i.http.status}`);
    // Origem longe dos usuários: a borda da Azion no Brasil/LatAm resolve latência e egress.
    if (category !== 'saas' && i.service?.region && !isSouthAmerica(i.service.region)) add(5, `origem em ${i.service.region}, fora da América do Sul`);
  }
  return { category, score: Math.max(0, Math.min(100, score)), reasons, pitch: pitchFor(category, i) };
}
