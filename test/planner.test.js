import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseZoneFile } from '../src/lib/parsers.js';
import {
  DEFAULT_OPTIONS,
  buildPlan,
  certificateCovers,
  defaultProxied,
  groupOrigins,
  relativeName,
  sanitize,
  txtRdata,
  azionRdata,
} from '../src/lib/planner.js';
import { executePlan } from '../src/lib/executor.js';

const { records } = parseZoneFile(
  readFileSync(new URL('./fixtures/example.com.cloudflare.txt', import.meta.url), 'utf8'),
  'cloudflare',
);
const selected = new Set(records.map((r) => r.id));
const proxiedByHost = Object.fromEntries(records.filter((r) => defaultProxied(r, records)).map((r) => [r.name, true]));

describe('helpers', () => {
  it('sanitize e relativeName', () => {
    expect(sanitize('192.0.2.10')).toBe('192-0-2-10');
    expect(sanitize('Origin-LB.example.net.')).toBe('origin-lb-example-net');
    expect(relativeName('example.com', 'example.com')).toBe('@');
    expect(relativeName('a.b.example.com', 'example.com.')).toBe('a.b');
    expect(relativeName('other.org', 'example.com')).toBeNull();
  });

  it('azionRdata tira o ponto final dos hosts, que a API recusa', () => {
    expect(azionRdata('CNAME', 'mail.ita.locamail.com.br.')).toBe('mail.ita.locamail.com.br');
    expect(azionRdata('ANAME', 'x.map.azionedge.net.')).toBe('x.map.azionedge.net');
    expect(azionRdata('MX', '10 aspmx.l.google.com.')).toBe('10 aspmx.l.google.com');
    expect(azionRdata('SRV', '10 60 5060 sip.example.org.')).toBe('10 60 5060 sip.example.org');
    expect(azionRdata('NS', 'ns1.example-dns.net.')).toBe('ns1.example-dns.net');
    expect(azionRdata('A', '192.0.2.1')).toBe('192.0.2.1');
    expect(azionRdata('TXT', '"v=spf1 ~all"')).toBe('v=spf1 ~all');
    expect(azionRdata('CAA', '0 issue "letsencrypt.org"')).toBe('0 issue "letsencrypt.org"');
  });

  it('txtRdata concatena strings e remove aspas', () => {
    expect(txtRdata('"v=spf1 ~all"')).toBe('v=spf1 ~all');
    expect(txtRdata('"k=rsa; p=AB" "CD"')).toBe('k=rsa; p=ABCD');
  });

  it('certificateCovers respeita wildcard de um nível', () => {
    expect(certificateCovers(['*.example.com'], 'www.example.com')).toBe(true);
    expect(certificateCovers(['*.example.com'], 'example.com')).toBe(false);
    expect(certificateCovers(['*.example.com'], 'a.b.example.com')).toBe(false);
    expect(certificateCovers(['example.com', '*.example.com'], 'example.com')).toBe(true);
  });

  it('defaultProxied sem flag ignora hosts de e-mail e destinos de MX', () => {
    const recs = [
      { id: '1', name: 'www.a.com', type: 'A', value: '192.0.2.1', proxied: null },
      { id: '2', name: 'mail.a.com', type: 'A', value: '192.0.2.2', proxied: null },
      { id: '3', name: 'mx.a.com', type: 'A', value: '192.0.2.3', proxied: null },
      { id: '4', name: 'a.com', type: 'MX', value: '10 mx.a.com.', proxied: null },
    ];
    expect(recs.map((r) => defaultProxied(r, recs))).toEqual([true, false, false, false]);
    // Target que já está na Azion não vira Connector, mesmo marcado como proxied.
    expect(defaultProxied({ id: '6', name: 'staging.a.com', type: 'CNAME', value: 'g0t37bbdkp8.map.azionedge.net.', proxied: true }, recs)).toBe(false);
    const cname = { id: '5', name: 'cdn.a.com', type: 'CNAME', value: 'www.a.com.', proxied: null };
    expect(defaultProxied(cname, [...recs, cname], 'a.com')).toBe(false); // CNAME para a própria zona
    expect(defaultProxied({ ...cname, value: 'lb.other.net.' }, recs, 'a.com')).toBe(true);
  });
});

describe('groupOrigins', () => {
  it('cria 1 grupo por target único', () => {
    const groups = groupOrigins(records, proxiedByHost, selected);
    expect(groups.map((g) => [g.key, g.hostnames])).toEqual([
      ['192-0-2-10', ['example.com', 'blog.example.com']],
      ['192-0-2-20', ['api.example.com']],
      ['origin-lb-example-net', ['www.example.com', 'app.example.com']],
    ]);
  });
});

describe('buildPlan', () => {
  const plan = buildPlan({ records, zone: { id: 4821, domain: 'example.com' }, selected, proxiedByHost, options: DEFAULT_OPTIONS });

  it('gera a cadeia completa por Connector', () => {
    expect(plan.summary).toMatchObject({ connectors: 3, applications: 3, workloads: 3 });
    expect(plan.summary.rulesPerApplication).toBe(8);
    const first = plan.steps.filter((s) => s.group === '192-0-2-10').map((s) => s.tool);
    expect(first[0]).toBe('azion_create_connector');
    expect(plan.steps.find((s) => s.id === 'connector:origin-lb-example-net').args[0].name).toBe('origin-lb-example-net');
    expect(plan.steps.find((s) => s.id === 'connector:192-0-2-10').args[0].name).toBe('origin-192-0-2-10');
    expect(first[1]).toBe('azion_create_application');
    expect(first.at(-2)).toBe('azion_create_workload');
    expect(first.at(-1)).toBe('azion_create_workload_deployment');
  });

  it('reescreve o DNS dos hostnames migrados e copia o resto', () => {
    const dns = plan.steps.filter((s) => s.tool === 'azion_create_dns_record').map((s) => s.args[1]);
    const byName = (n, t) => dns.find((d) => d.name === n && d.type === t);
    expect(byName('@', 'ANAME').rdata[0]).toMatchObject({ $ref: 'workload:192-0-2-10', field: 'workload_domain' });
    expect(byName('www', 'CNAME').rdata[0].$ref).toBe('workload:origin-lb-example-net');
    expect(byName('@', 'A')).toBeUndefined(); // substituído pelo ANAME
    expect(byName('@', 'AAAA')).toBeUndefined(); // conflita com o ANAME
    expect(byName('mail', 'A').rdata).toEqual(['198.51.100.5']);
    expect(byName('@', 'MX').rdata).toEqual(['10 mail.example.com']);
    expect(byName('s1._domainkey', 'TXT').rdata).toEqual(['k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA']);
    expect(dns.some((d) => d.type === 'NS' || d.type === 'SOA')).toBe(false);
  });

  it('aplica headers com o domínio do Workload', () => {
    const secure = plan.steps.find((s) => s.id === 'rule:192-0-2-10:resp:1').args[1];
    expect(secure.behaviors).toHaveLength(7);
    expect(secure.behaviors.find((b) => b.attributes.value.startsWith('Permissions-Policy')).attributes.value).toBe(
      'Permissions-Policy: geolocation=(self "https://example.com"), microphone=()',
    );
  });

  it('Forward Cookies independe dos cookies na Cache Key', () => {
    const withCookies = (cache) =>
      buildPlan({ records, zone: { id: 4821, domain: 'example.com' }, selected, proxiedByHost, options: { ...DEFAULT_OPTIONS, cache: { ...DEFAULT_OPTIONS.cache, ...cache } } });
    const forwards = (p) => p.steps.find((s) => s.id === 'rule:192-0-2-10:req:1').args[1].behaviors.some((b) => b.type === 'forward_cookies');
    expect(forwards(withCookies({ forwardCookies: true, cookieMode: 'none' }))).toBe(true);
    expect(forwards(withCookies({ forwardCookies: false, cookieMode: 'all' }))).toBe(false);
  });
});

describe('executePlan', () => {
  const plan = buildPlan({ records, zone: { id: 4821, domain: 'example.com' }, selected, proxiedByHost });

  it('dry run só faz leituras', async () => {
    const writes = vi.fn();
    const client = new Proxy({}, { get: (_, tool) => (String(tool).startsWith('azion_list_') ? async () => [] : writes) });
    const events = [];
    const out = await executePlan(plan, { client, dryRun: true, onEvent: (e) => events.push(e) });
    expect(out.summary.failed).toBe(0);
    const aname = events.find((e) => e.step?.id === 'dns:@:ANAME');
    expect(aname.payload[1].rdata[0]).toBe('<workload-192-0-2-10>.map.azionedge.net');
    expect(writes).not.toHaveBeenCalled();
  });

  it('pula dependentes quando um passo falha', async () => {
    let n = 0;
    const client = new Proxy(
      {},
      {
        get: (_, tool) => async () => {
          if (String(tool).startsWith('azion_list_')) return [];
          if (tool === 'azion_create_connector') throw Object.assign(new Error('boom'), { status: 400 });
          return { id: ++n, workload_domain: 'x.map.azionedge.net' };
        },
      },
    );
    const out = await executePlan(plan, { client, dryRun: false });
    expect(out.failed.has('connector:192-0-2-10')).toBe(true);
    expect(out.failed.has('rule:192-0-2-10:req:1')).toBe(true); // usa set_connector
    expect(out.failed.has('application:192-0-2-10')).toBe(false);
    expect(out.created.some((c) => c.step.id === 'dns:@:MX')).toBe(true);
  });

  it('reutiliza recursos existentes e não duplica', async () => {
    const calls = [];
    const existing = {
      azion_list_dns_zones: [],
      azion_list_connectors: [{ id: 180066, name: 'origin-192-0-2-10' }],
      azion_list_applications: [{ id: 555, name: 'app-192-0-2-10' }],
      azion_list_cache_settings: [{ id: 371153, name: 'estaticos' }],
      azion_list_workloads: [{ id: 777, name: 'wl-192-0-2-10', workload_domain: 'abc.map.azionedge.net' }],
      azion_list_dns_records: [{ id: 9, name: 'mail', type: 'A', rdata: ['203.0.113.99'] }],
    };
    const client = new Proxy(
      {},
      {
        get: (_, tool) => async (...args) => {
          if (String(tool).startsWith('azion_list_')) return existing[tool] || [];
          calls.push([tool, args]);
          return { id: calls.length + 1000, workload_domain: 'new.map.azionedge.net' };
        },
      },
    );
    const events = [];
    const out = await executePlan(plan, { client, dryRun: false, onEvent: (e) => events.push(e) });
    const created = calls.map(([t, a]) => `${t}:${JSON.stringify(a.at(-1).name)}`);
    expect(created).not.toContain('azion_create_connector:"origin-192-0-2-10"');
    expect(created).not.toContain('azion_create_application:"app-192-0-2-10"');
    expect(created).toContain('azion_create_connector:"origin-192-0-2-20"');
    // Regras do app reutilizado são criadas nele (id 555).
    expect(calls.some(([t, a]) => t === 'azion_create_request_rule' && a[0] === 555)).toBe(true);
    // ANAME aponta para o workload reutilizado.
    const aname = calls.find(([t, a]) => t === 'azion_create_dns_record' && a[1].type === 'ANAME');
    expect(aname[1][1].rdata).toEqual(['abc.map.azionedge.net']);
    // Registro existente com valor diferente não é sobrescrito.
    expect(calls.some(([t, a]) => t === 'azion_create_dns_record' && a[1].name === 'mail')).toBe(false);
    expect(events.some((e) => e.level === 'warn' && e.message.includes('DNS A mail'))).toBe(true);
    expect(out.summary.reused).toBeGreaterThanOrEqual(5);
  });

  it('usa a sintaxe ${...} nas variáveis do Rules Engine', () => {
    const vars = plan.steps.filter((s) => s.kind === 'rule').flatMap((s) => s.args[1].criteria.flat().map((c) => c.variable));
    expect(new Set(vars)).toEqual(new Set(['${scheme}', '${request_uri}']));
  });
});
