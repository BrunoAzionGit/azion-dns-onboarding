// Transforma registros DNS + escolhas do wizard em um plano de provisionamento ordenado.
// O plano é uma lista de passos { id, tool, args, label, kind } em que args pode conter
// referências { $ref: '<id do passo>', field: 'id' } resolvidas pelo executor.

import { addSecuritySteps, securityName } from './security.js';

export const DEFAULT_STATIC_REGEX =
  '\\.(js|css|aif|aiff|au|avi|bin|cab|carb|cct|cdf|class|doc|dcr|dtd|exe|flv|gcf|gff|grv|hdml|hqx|ini|mov|mp3|nc|pct|pdf|ppc|pws|swa|swf|txt|vbs|w32|wav|wbmp|wml|wmlc|wmls|wmlsc|xsd|zip|jxr|hdp|wdp|pict|mid|midi|ttf|eot|otf|svgz|jar)$';
export const DEFAULT_IMAGE_REGEX = '\\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$';

export const DEFAULT_SECURE_HEADERS = [
  { name: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload', enabled: true },
  { name: 'X-Content-Type-Options', value: 'nosniff', enabled: true },
  { name: 'X-XSS-Protection', value: '0', enabled: true },
  { name: 'Permissions-Policy', value: 'geolocation=(self "https://${domain}"), microphone=()', enabled: true },
  { name: 'Content-Security-Policy', value: 'upgrade-insecure-requests', enabled: true },
  { name: 'X-Frame-Options', value: 'SAMEORIGIN', enabled: true },
  { name: 'Referrer-Policy', value: 'origin', enabled: true },
];

export const DEFAULT_FILTER_HEADERS = [
  { name: 'Server', enabled: true },
  { name: 'X-Powered-By', enabled: true },
  { name: 'X-Forwarded-For', enabled: true },
];

export const DEFAULT_OPTIONS = {
  cache: {
    staticTtl: 2592000, // 30 dias
    imageTtl: 604800, // 7 dias
    htmlTtl: null, // null = respeitar a origem
    staticRegex: DEFAULT_STATIC_REGEX,
    imageRegex: DEFAULT_IMAGE_REGEX,
    bypass: ['/api/*', '/admin/*'],
    gzip: true,
    forwardCookies: true, // envia Cookie à origem e devolve o Set-Cookie
    cookieMode: 'list', // Cache Key: none | list | all
    cookies: ['session_id', 'cart_id'],
  },
  headers: {
    secure: DEFAULT_SECURE_HEADERS,
    filter: DEFAULT_FILTER_HEADERS,
    httpsRedirect: true,
  },
};

export const TTL_CHOICES = [
  { label: 'Respeitar origem', value: null },
  { label: '1 hora', value: 3600 },
  { label: '1 dia', value: 86400 },
  { label: '7 dias', value: 604800 },
  { label: '30 dias', value: 2592000 },
  { label: '1 ano', value: 31536000 },
];

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const MAIL_HINT = /^(mail|smtp|imap|pop3?|mx\d*|ftp|sftp|autodiscover|autoconfig|vpn|ssh)\./;

export const stripDot = (s) => s.replace(/\.$/, '');

// Nome usado nos recursos: "origin-192-0-2-10", "origin-lb-example-net".
export function sanitize(target) {
  return stripDot(target)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function relativeName(fqdn, zoneDomain) {
  const name = stripDot(fqdn).toLowerCase();
  const zone = stripDot(zoneDomain).toLowerCase();
  if (name === zone) return '@';
  if (name.endsWith(`.${zone}`)) return name.slice(0, -(zone.length + 1));
  return null; // fora da zona
}

// Registros que nunca são copiados: SOA e NS da apex são da Azion.
export function isManagedByAzion(record, zoneDomain) {
  if (record.type === 'SOA') return true;
  return record.type === 'NS' && relativeName(record.name, zoneDomain) === '@';
}

// Target que já é um domínio da Azion (workload/edge antigos): não faz sentido virar Connector.
export function isAzionTarget(value) {
  return /\.(azionedge\.net|azioncdn\.net|azion\.net)\.?$/i.test(value.trim());
}

export function isOriginCandidate(record) {
  return record.type === 'A' || record.type === 'CNAME';
}

// Proxied por padrão: o que o arquivo diz (Cloudflare); senão todo A/CNAME que não pareça e-mail/infra,
// nem seja destino de MX, nem seja CNAME para outro nome da própria zona (o destino já vira Connector).
export function defaultProxied(record, records, zoneDomain = '') {
  if (!isOriginCandidate(record)) return false;
  if (isAzionTarget(record.value)) return false;
  if (record.proxied === true || record.proxied === false) return record.proxied;
  if (record.name.startsWith('*.')) return false;
  const zone = stripDot(zoneDomain).toLowerCase();
  if (record.type === 'CNAME' && zone) {
    const target = stripDot(record.value).toLowerCase();
    if (target === zone || target.endsWith(`.${zone}`)) return false;
  }
  if (MAIL_HINT.test(`${record.name}.`)) return false;
  const mxTargets = new Set(
    records.filter((r) => r.type === 'MX').map((r) => stripDot(r.value.split(/\s+/)[1] || '').toLowerCase()),
  );
  return !mxTargets.has(record.name);
}

// Nome do Connector: o próprio target sanitizado; IPs ganham o prefixo "origin-".
export function connectorName({ key, kind }) {
  return kind === 'IP' || !/^[a-z]/.test(key) ? `origin-${key}` : key;
}

// Agrupa hostnames proxied pelo valor do apontamento: 1 Connector por target único.
export function groupOrigins(records, proxiedByHost, selected) {
  const groups = new Map();
  for (const r of records) {
    if (!isOriginCandidate(r) || !selected.has(r.id) || !proxiedByHost[r.name]) continue;
    const target = stripDot(r.value).toLowerCase();
    if (!groups.has(target)) {
      groups.set(target, {
        key: sanitize(target),
        target,
        kind: IPV4.test(target) ? 'IP' : 'FQDN',
        hostnames: [],
        types: new Set(),
      });
    }
    const g = groups.get(target);
    if (!g.hostnames.includes(r.name)) g.hostnames.push(r.name);
    g.types.add(r.type);
  }
  return [...groups.values()].map((g) => ({ ...g, types: [...g.types], connectorName: connectorName(g) }));
}

// Variáveis do Rules Engine. O enum do schema na spec v4 lista "$(request_uri)", mas a API recusa
// ("is not a valid choice"); a tabela de variáveis da mesma spec e a API usam "${request_uri}".
export const VAR = { requestUri: '${request_uri}', scheme: '${scheme}' };

// Converte "/api/*" em critério do Rules Engine.
export function bypassCriterion(pattern, conditional) {
  const p = pattern.trim();
  if (p.endsWith('*')) {
    return { conditional, variable: VAR.requestUri, operator: 'starts_with', argument: p.slice(0, -1) };
  }
  return { conditional, variable: VAR.requestUri, operator: 'is_equal', argument: p };
}

const always = (conditional = 'if') => ({ conditional, variable: VAR.requestUri, operator: 'starts_with', argument: '/' });

// TXT: a API recebe o texto sem aspas; strings BIND quebradas ("a" "b") são concatenadas.
export function txtRdata(value) {
  const parts = [...value.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  return parts.length ? parts.join('') : value;
}

// Posição do nome de host no rdata, por tipo (MX: "prioridade host", SRV: "prioridade peso porta host").
const RDATA_HOST_FIELD = { CNAME: 0, ANAME: 0, NS: 0, PTR: 0, MX: 1, SRV: 3 };

// rdata no formato da API: arquivos de zona escrevem hosts como FQDN absoluto ("mail.example.com."),
// mas a API recusa o ponto final ("Please enter the domain name following the format FQDN").
export function azionRdata(type, value) {
  if (type === 'TXT') return txtRdata(value);
  const field = RDATA_HOST_FIELD[type];
  if (field === undefined) return value;
  const parts = value.trim().split(/\s+/);
  if (parts[field]) parts[field] = stripDot(parts[field]);
  return parts.join(' ');
}

function cacheVaryByCookies(cache) {
  if (cache.cookieMode === 'all') return { behavior: 'all' };
  if (cache.cookieMode === 'list' && cache.cookies.length) return { behavior: 'allowlist', cookie_names: cache.cookies };
  return null;
}

function cacheSettingBody(name, ttl, cache) {
  const vary = cacheVaryByCookies(cache);
  return {
    name,
    browser_cache: ttl == null ? { behavior: 'honor' } : { behavior: 'override', max_age: ttl },
    modules: {
      cache: ttl == null ? { behavior: 'honor' } : { behavior: 'override', max_age: ttl },
      ...(vary ? { application_accelerator: { cache_vary_by_cookies: vary } } : {}),
    },
  };
}

export const ref = (stepId, field = 'id') => ({ $ref: stepId, field });

// Passos 1 a 5 de cada origem: Connector, Application, Cache Settings e regras das duas fases.
// Usado pelo wizard de DNS e pelo POC Deploy. Retorna os ids dos passos do Connector e da Application.
// connector: { name, transport, httpPort, httpsPort, host } (host: '${host}', 'target' ou um valor fixo)
// application: { name, debug }
export function addDeliverySteps(add, { key, target, domain, connector, application, options = DEFAULT_OPTIONS }) {
  const { cache, headers } = options;
  // Planos antigos sem forwardCookies: o cookieMode decidia as duas coisas.
  const forwardCookies = cache.forwardCookies ?? cache.cookieMode !== 'none';
  const cid = `connector:${key}`;
  const aid = `application:${key}`;

  // 1. Connector
  add({
    id: cid,
    kind: 'connector',
    group: key,
    tool: 'azion_create_connector',
    label: `Connector ${connector.name}`,
    lookup: { tool: 'azion_list_connectors', args: [], match: [{ name: connector.name }] },
    args: [
      {
        name: connector.name,
        type: 'http',
        active: true,
        attributes: {
          addresses: [{ address: target, http_port: Number(connector.httpPort), https_port: Number(connector.httpsPort) }],
          connection_options: {
            transport_policy: connector.transport,
            host: connector.host === 'target' ? target : connector.host || '${host}',
            dns_resolution: 'both',
          },
        },
      },
    ],
  });

  // 2. Application
  add({
    id: aid,
    kind: 'application',
    group: key,
    tool: 'azion_create_application',
    label: `Application ${application.name}`,
    lookup: { tool: 'azion_list_applications', args: [], match: [{ name: application.name }] },
    args: [
      {
        name: application.name,
        active: true,
        ...(application.debug ? { debug: true } : {}),
        modules: {
          cache: { enabled: true },
          // Sempre ligado: forward_cookies (ligado por padrão), variar o cache por cookie e outras regras
          // dependem do módulo. Desligado, a criação dessas regras falha. O módulo pode gerar custo de uso.
          application_accelerator: { enabled: true },
        },
      },
    ],
  });

  // 3. Cache Settings
  const cs = {
    static: `cache:${key}:static`,
    images: `cache:${key}:images`,
    default: `cache:${key}:default`,
  };
  const addCache = (id, label, name, ttl) =>
    add({
      id,
      kind: 'cache',
      group: key,
      tool: 'azion_create_cache_setting',
      label,
      lookup: { tool: 'azion_list_cache_settings', args: [ref(aid)], match: [{ name }] },
      args: [ref(aid), cacheSettingBody(name, ttl, cache)],
    });
  addCache(cs.static, 'Cache estáticos', 'estaticos', cache.staticTtl);
  addCache(cs.images, 'Cache imagens', 'imagens', cache.imageTtl);
  addCache(cs.default, 'Cache padrão', 'padrao', cache.htmlTtl);

  // 4. Rules Engine — Request phase
  const reqRules = [];
  if (headers.httpsRedirect) {
    reqRules.push({
      name: 'Redirect HTTP para HTTPS',
      criteria: [[{ conditional: 'if', variable: VAR.scheme, operator: 'is_equal', argument: 'http' }]],
      behaviors: [{ type: 'redirect_http_to_https' }],
    });
  }
  reqRules.push({
    name: 'Origem padrão',
    criteria: [[always()]],
    behaviors: [
      { type: 'set_connector', attributes: { value: ref(cid) } },
      { type: 'set_cache_policy', attributes: { value: ref(cs.default) } },
      ...(forwardCookies ? [{ type: 'forward_cookies' }] : []),
    ],
  });
  reqRules.push({
    name: 'Cache estáticos',
    criteria: [[{ conditional: 'if', variable: VAR.requestUri, operator: 'matches', argument: cache.staticRegex }]],
    behaviors: [{ type: 'set_cache_policy', attributes: { value: ref(cs.static) } }],
  });
  reqRules.push({
    name: 'Cache imagens',
    criteria: [[{ conditional: 'if', variable: VAR.requestUri, operator: 'matches', argument: cache.imageRegex }]],
    behaviors: [{ type: 'set_cache_policy', attributes: { value: ref(cs.images) } }],
  });
  // Até 10 critérios por grupo e 5 grupos por regra.
  const bypass = cache.bypass.filter(Boolean);
  for (let i = 0; i < bypass.length; i += 10) {
    const chunk = bypass.slice(i, i + 10);
    reqRules.push({
      name: bypass.length > 10 ? `Bypass cache ${i / 10 + 1}` : 'Bypass cache',
      criteria: [chunk.map((p, j) => bypassCriterion(p, j === 0 ? 'if' : 'or'))],
      behaviors: [{ type: 'bypass_cache' }, ...(forwardCookies ? [{ type: 'forward_cookies' }] : [])],
    });
  }
  reqRules.forEach((rule, i) =>
    add({
      id: `rule:${key}:req:${i}`,
      kind: 'rule',
      group: key,
      tool: 'azion_create_request_rule',
      label: `Regra: ${rule.name}`,
      lookup: { tool: 'azion_list_request_rules', args: [ref(aid)], match: [{ name: rule.name }] },
      args: [ref(aid), { active: true, ...rule }],
    }),
  );

  // 5. Rules Engine — Response phase
  const respRules = [];
  if (cache.gzip) {
    respRules.push({ name: 'Compressão Gzip', criteria: [[always()]], behaviors: [{ type: 'enable_gzip' }] });
  }
  const secure = headers.secure.filter((h) => h.enabled && h.name.trim());
  for (let i = 0; i < secure.length; i += 10) {
    respRules.push({
      name: 'Secure headers',
      criteria: [[always()]],
      behaviors: secure.slice(i, i + 10).map((h) => ({
        type: 'add_response_header',
        attributes: { value: `${h.name.trim()}: ${h.value.replaceAll('${domain}', domain)}` },
      })),
    });
  }
  const filters = headers.filter.filter((h) => h.enabled && h.name.trim());
  if (filters.length) {
    respRules.push({
      name: 'Filtrar headers da origem',
      criteria: [[always()]],
      behaviors: filters.map((h) => ({ type: 'filter_response_header', attributes: { value: h.name.trim() } })),
    });
  }
  respRules.forEach((rule, i) =>
    add({
      id: `rule:${key}:resp:${i}`,
      kind: 'rule',
      group: key,
      tool: 'azion_create_response_rule',
      label: `Regra: ${rule.name}`,
      lookup: { tool: 'azion_list_response_rules', args: [ref(aid)], match: [{ name: rule.name }] },
      args: [ref(aid), { active: true, ...rule }],
    }),
  );

  return { cid, aid };
}

export function buildPlan({
  records,
  zone, // { id, domain } ou { create: true, domain }
  selected, // Set de ids de registros a provisionar
  proxiedByHost, // { 'www.example.com': true }
  connectorOptions = {}, // por target: { transport, httpPort, httpsPort, host }
  workloadOptions = {}, // por target: { name, certificateId, firewallId }
  options = DEFAULT_OPTIONS,
  security = null, // src/lib/security.js: Firewall da migração para os Workloads sem Firewall escolhido
  applicationDebug = false, // Debug Rules nas Applications
}) {
  const steps = [];
  const warnings = [];
  const add = (step) => {
    steps.push(step);
    return step.id;
  };
  const zoneDomain = stripDot(zone.domain).toLowerCase();

  // 0. Zona
  let zoneRef = zone.id;
  if (zone.create) {
    zoneRef = ref(
      add({
        id: 'zone',
        kind: 'dns',
        tool: 'azion_create_dns_zone',
        label: `Zona ${zoneDomain}`,
        lookup: { tool: 'azion_list_dns_zones', args: [], match: [{ domain: zoneDomain }, { name: zoneDomain }] },
        args: [{ name: zoneDomain, domain: zoneDomain, active: true }],
      }),
    );
  }

  const origins = groupOrigins(records, proxiedByHost, selected);
  const hostToWorkload = new Map();

  // Segurança: um Firewall para a zona, criado só se algum Workload for usá-lo.
  const usesNewFirewall = origins.some((g) => !workloadOptions[g.target]?.firewallId);
  const fwStep = usesNewFirewall ? addSecuritySteps(add, { name: securityName(zoneDomain), security, warnings }) : null;

  for (const g of origins) {
    const co = { transport: 'force_https', httpPort: 80, httpsPort: 443, host: '${host}', ...connectorOptions[g.target] };
    const wo = { name: `wl-${g.key}`, certificateId: null, firewallId: null, ...workloadOptions[g.target] };
    const wid = `workload:${g.key}`;

    const { aid } = addDeliverySteps(add, {
      key: g.key,
      target: g.target,
      domain: g.hostnames[0],
      connector: { ...co, name: g.connectorName },
      application: { name: `app-${g.key}`, debug: applicationDebug },
      options,
    });

    // 6. Workload + deployment (Application + Firewall)
    if (wo.certificateId) {
      const cert = wo.certificate;
      if (cert?.subject_name?.length) {
        const uncovered = g.hostnames.filter((h) => !certificateCovers(cert.subject_name, h));
        if (uncovered.length) warnings.push(`${wo.name}: o certificado não cobre ${uncovered.join(', ')}`);
      }
    } else {
      warnings.push(`${wo.name}: sem certificado selecionado; HTTPS usará o certificado padrão da Azion`);
    }
    add({
      id: wid,
      kind: 'workload',
      group: g.key,
      tool: 'azion_create_workload',
      label: `Workload ${wo.name}`,
      lookup: { tool: 'azion_list_workloads', args: [], match: [{ name: wo.name }] },
      args: [
        {
          name: wo.name,
          active: true,
          domains: g.hostnames,
          workload_domain_allow_access: true,
          protocols: { http: { http_ports: [80], https_ports: [443] } },
          ...(wo.certificateId ? { tls: { certificate: Number(wo.certificateId), minimum_version: 'tls_1_2' } } : {}),
        },
      ],
    });
    add({
      id: `deployment:${g.key}`,
      kind: 'workload',
      group: g.key,
      tool: 'azion_create_workload_deployment',
      label: `Deployment ${wo.name}`,
      lookup: { tool: 'azion_list_workload_deployments', args: [ref(wid)], match: [{ name: `deploy-${g.key}` }] },
      args: [
        ref(wid),
        {
          name: `deploy-${g.key}`,
          active: true,
          current: true,
          strategy: {
            type: 'default',
            attributes: {
              application: ref(aid),
              ...(wo.firewallId ? { firewall: Number(wo.firewallId) } : fwStep ? { firewall: ref(fwStep) } : {}),
            },
          },
        },
      ],
    });
    g.hostnames.forEach((h) => hostToWorkload.set(h, wid));
  }

  // 7. DNS: agrupa por nome+tipo (a API recebe rdata como lista).
  const byKey = new Map();
  for (const r of records) {
    if (!selected.has(r.id)) continue;
    if (isManagedByAzion(r, zoneDomain)) continue;
    const rel = relativeName(r.name, zoneDomain);
    if (rel == null) {
      warnings.push(`${r.name} está fora da zona ${zoneDomain} e foi ignorado`);
      continue;
    }
    const migrated = hostToWorkload.has(r.name);
    // Hostname migrado: A/AAAA/CNAME originais dão lugar ao apontamento para o Workload.
    if (migrated && ['A', 'AAAA', 'CNAME'].includes(r.type)) {
      if (r.type === 'AAAA') warnings.push(`${r.name} AAAA ${r.value} removido: o hostname passa a apontar para o Workload`);
      continue;
    }
    if (migrated && rel !== '@') {
      warnings.push(`${r.name} ${r.type} pode conflitar com o CNAME do Workload`);
    }
    const key = `${rel}|${r.type}`;
    if (!byKey.has(key)) byKey.set(key, { name: rel, type: r.type, ttl: r.ttl, rdata: [] });
    const entry = byKey.get(key);
    entry.ttl = Math.min(entry.ttl, r.ttl);
    entry.rdata.push(azionRdata(r.type, r.value));
  }
  for (const [host, wid] of hostToWorkload) {
    const rel = relativeName(host, zoneDomain);
    if (rel == null) {
      warnings.push(`${host} está fora da zona ${zoneDomain}; aponte o DNS manualmente para o Workload`);
      continue;
    }
    byKey.set(`${rel}|migrated`, {
      name: rel,
      type: rel === '@' ? 'ANAME' : 'CNAME',
      ttl: 300,
      rdata: [ref(wid, 'workload_domain')],
    });
  }
  for (const rec of byKey.values()) {
    add({
      id: `dns:${rec.name}:${rec.type}`,
      kind: 'dns',
      tool: 'azion_create_dns_record',
      label: `DNS ${rec.type} ${rec.name}`,
      // Registro existente com outro valor não é alterado: o executor avisa para ajuste manual.
      lookup: { tool: 'azion_list_dns_records', args: [zoneRef], match: [{ name: rec.name, type: rec.type }], compare: 'rdata' },
      args: [zoneRef, { name: rec.name, type: rec.type, ttl: Math.max(1, rec.ttl), rdata: rec.rdata, policy: 'simple' }],
    });
  }

  return {
    steps,
    warnings,
    origins,
    summary: {
      connectors: origins.length,
      applications: origins.length,
      workloads: origins.length,
      rulesPerApplication: origins.length ? steps.filter((s) => s.kind === 'rule').length / origins.length : 0,
      dnsRecords: byKey.size,
      firewall: fwStep ? securityName(zoneDomain) : null,
      firewallRules: steps.filter((s) => s.kind === 'fwrule').length,
      total: steps.length,
    },
  };
}

// subject_name pode trazer wildcards (*.example.com), que não cobrem a apex nem níveis extras.
export function certificateCovers(subjectNames, host) {
  const h = host.toLowerCase();
  return subjectNames.some((raw) => {
    const s = String(raw).toLowerCase().replace(/^cn=/, '');
    if (s === h) return true;
    if (s.startsWith('*.')) {
      const base = s.slice(2);
      return h.endsWith(`.${base}`) && !h.slice(0, -(base.length + 1)).includes('.');
    }
    return false;
  });
}
