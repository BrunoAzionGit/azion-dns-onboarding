import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDemoFetch, DEMO_ORG } from '../src/demo.ts';
import { handleRequest } from '../src/handler.ts';
import { certHints, confidenceOf, confirmByRdap, findRelated, parseRdapOwner, registrableDomain, sameOwner, type Candidate } from '../src/related.ts';
import { discoverSubdomains } from '../src/subdomains.ts';
import { createResolver } from '../src/dns.ts';
import { pemToDer, subjectOrganizations } from '../src/x509.ts';

const D = 'acme.com.br';
const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

describe('certificado', () => {
  it('lê o O= do subject, não o do emissor', () => {
    expect(subjectOrganizations(pemToDer(fixture('magazineluiza-ov.pem')))).toEqual(['MAGAZINE LUIZA S/A']);
  });
  it('DV não tem organização', () => {
    expect(subjectOrganizations(pemToDer(fixture('letsencrypt-dv.pem')))).toEqual([]);
  });
});

describe('domínio registrável', () => {
  it.each([
    ['app.loja.com.br', 'loja.com.br'],
    ['x.y.projeto.dev.br', 'projeto.dev.br'],
    ['*.acme.com', 'acme.com'],
    ['api.mglu.io', 'mglu.io'],
    ['shop.acme.co.uk', 'acme.co.uk'],
    ['com.br', null],
    ['localhost', null],
  ])('%s → %s', (host, d) => expect(registrableDomain(host)).toBe(d));
});

describe('RDAP', () => {
  const pj = { entities: [{ roles: ['registrant'], publicIds: [{ type: 'cnpj', identifier: '47.960.950/0001-21' }], vcardArray: ['vcard', [['fn', {}, 'text', 'MAGAZINE LUIZA S/A']]] }] } as never;
  it('titular e CNPJ do .br', () => {
    expect(parseRdapOwner(pj)).toEqual({ name: 'MAGAZINE LUIZA S/A', cnpj: '47.960.950/0001-21', cnpjRoot: '47960950', kind: 'pj' });
  });
  it('pessoa física não expõe nome nem CPF', () => {
    const pf = { entities: [{ roles: ['registrant'], publicIds: [{ type: 'cpf', identifier: '123.456.789-00' }], vcardArray: ['vcard', [['fn', {}, 'text', 'Fulano de Tal']]] }] } as never;
    expect(parseRdapOwner(pf)).toEqual({ name: null, cnpj: null, cnpjRoot: null, kind: 'pf' });
  });
  it('dado oculto vira null', () => {
    const red = { entities: [{ roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'REDACTED FOR PRIVACY']]] }] } as never;
    expect(parseRdapOwner(red).name).toBeNull();
  });
  it('mesmo dono: CNPJ raiz (matriz e filial) vale mais que o nome', () => {
    const a = { name: 'Acme S/A', cnpj: null, cnpjRoot: '12345678', kind: 'pj' as const };
    expect(sameOwner(a, { ...a, name: 'Outro nome' })).toBe(true);
    expect(sameOwner(a, { ...a, cnpjRoot: '99999999' })).toBe(false);
    expect(sameOwner({ ...a, cnpjRoot: null }, { name: 'ACME S.A.', cnpj: null, cnpjRoot: null, kind: null })).toBe(true);
    expect(sameOwner({ ...a, cnpjRoot: null }, { name: 'Outra', cnpj: null, cnpjRoot: null, kind: null })).toBeNull();
  });
});

describe('confiança', () => {
  const src = (...types: Candidate['sources'][number]['type'][]) => types.map((type) => ({ type, detail: '' }));
  const rdap = (same: boolean | null) => ({ name: 'X', cnpj: null, cnpjRoot: '1', kind: 'pj' as const, sameOwner: same });
  it.each([
    [src('cert-org'), null, 'alta'],
    [src('san'), null, 'média'],
    [src('securitytrails'), null, 'média'],
    [src('san', 'securitytrails'), null, 'alta'],
    [src('san'), rdap(true), 'alta'],
    [src('san'), rdap(false), 'baixa'],
    // Certificado da organização com outro CNPJ: subsidiária/marca adquirida, continua alta
    [src('cert-org'), rdap(false), 'alta'],
  ])('%j + rdap %j → %s', (sources, r, expected) => {
    expect(confidenceOf({ sources, rdap: r }).confidence).toBe(expected);
  });
  it('explica o caso da subsidiária', () => {
    expect(confidenceOf({ sources: src('cert-org'), rdap: rdap(false) }).notes.join(' ')).toMatch(/subsidiária/);
  });
});

describe('certHints', () => {
  const row = (id: number, issuer: string, names: string[]) => ({ id, issuer_name: issuer, not_before: `2026-0${id % 9}-01`, name_value: names.join('\n') });
  it('OV que cita o apex e SANs de outros domínios; ignora multi-tenant', () => {
    const many = Array.from({ length: 20 }, (_, i) => `cliente${i}.com.br`);
    const h = certHints([
      row(1, "C=US, O=Let's Encrypt, CN=R11", [D, 'outra.com.br']),
      row(2, 'C=BE, O=GlobalSign nv-sa, CN=GlobalSign OV', [`*.${D}`]),
      row(3, 'C=BE, O=GlobalSign nv-sa, CN=GlobalSign OV', [`api.${D}`]), // não cita o apex
      row(4, "C=US, O=Let's Encrypt, CN=R11", [D, ...many]),
    ], D);
    expect(h.ovIds).toEqual([2]);
    expect(h.sans).toEqual([{ host: 'outra.com.br', certId: 1 }]);
  });
});

describe('findRelated + confirmByRdap (demo)', () => {
  it('organização do certificado, SANs e titular', async () => {
    const { fetchImpl } = createDemoFetch(D);
    const r = await findRelated(D, {}, { fetchImpl });
    expect(r.owner).toMatchObject({ name: DEMO_ORG, cnpjRoot: '12345678' });
    expect(r.organizations).toEqual([DEMO_ORG]);
    const by = Object.fromEntries(r.candidates.map((c) => [c.domain, c]));
    expect(Object.keys(by).sort()).toEqual(['acme-pagamentos.com.br', 'acmeshop.com', 'marcaadquirida.com.br', 'parceiro-logistica.com.br']);
    expect(by['acme-pagamentos.com.br'].sources.map((s) => s.type).sort()).toEqual(['cert-org', 'san']);
    expect(by['parceiro-logistica.com.br'].confidence).toBe('média');
    expect(r.sources.find((s) => s.source === 'securitytrails')).toMatchObject({ ok: false, error: 'sem chave (informe no login do painel)' });

    const confirmed = Object.fromEntries((await confirmByRdap(r.owner, r.candidates, fetchImpl)).map((c) => [c.domain, c]));
    expect(confirmed['acme-pagamentos.com.br']).toMatchObject({ confidence: 'alta', rdap: { sameOwner: true, cnpj: '12.345.678/0002-71' } });
    expect(confirmed['marcaadquirida.com.br']).toMatchObject({ confidence: 'alta', rdap: { sameOwner: false } });
    expect(confirmed['parceiro-logistica.com.br']).toMatchObject({ confidence: 'baixa', rdap: { sameOwner: false } });
    expect(confirmed['acmeshop.com']).toMatchObject({ confidence: 'alta', rdap: { name: null, sameOwner: null } });
  });

  it('reaproveita os certificados do /discover sem consultar o crt.sh de novo', async () => {
    const demo = createDemoFetch(D);
    const disc = await discoverSubdomains(D, { fetchImpl: demo.fetchImpl, resolve: createResolver(demo.fetchImpl) });
    expect(disc.certHints).toMatchObject({ ovIds: [9001] });
    demo.calls.length = 0;
    const r = await findRelated(D, { hints: disc.certHints! }, { fetchImpl: demo.fetchImpl });
    expect(demo.calls.filter((c) => c.startsWith('crt.sh'))).toHaveLength(2); // PEM + busca por O=
    expect(r.candidates).toHaveLength(4);
  });

  it('organização informada pelo SE e SecurityTrails com chave', async () => {
    const demo = createDemoFetch(D);
    const r = await findRelated(D, { org: 'Outra Empresa' }, { fetchImpl: demo.fetchImpl, securityTrailsKey: 'k' });
    expect(r.organizations).toEqual(['Outra Empresa']);
    expect(demo.calls.some((c) => c.startsWith('crt.sh/') && c.includes('?d='))).toBe(false);
    const st = r.candidates.find((c) => c.domain === 'acme-fidelidade.com.br');
    expect(st).toMatchObject({ confidence: 'média', sources: [{ type: 'securitytrails' }] });
  });
});

describe('rotas /related e /rdap', () => {
  const call = (path: string, body: unknown) =>
    handleRequest(new Request(`https://fn.example${path}`, { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }),
      { getEnv: (k) => ({ DISCOVERY_TOKEN: 't' })[k], fetchImpl: createDemoFetch(D).fetchImpl });

  it('/related devolve titular e candidatos', async () => {
    const res = await call('/related', { domain: D });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.owner.cnpj).toBe('12.345.678/0001-90');
    expect(body.candidates.length).toBe(4);
  });

  it('/rdap valida o lote e ignora fontes desconhecidas', async () => {
    expect((await call('/rdap', { candidates: [] })).status).toBe(400);
    expect((await call('/rdap', { candidates: Array.from({ length: 11 }, (_, i) => ({ domain: `d${i}.com.br` })) })).status).toBe(400);
    expect((await call('/rdap', { candidates: [{ domain: 'não é domínio' }] })).status).toBe(400);
    const res = await call('/rdap', { owner: { cnpjRoot: '12345678', kind: 'pj' }, candidates: [{ domain: 'acme-pagamentos.com.br', sources: [{ type: 'hack', detail: 'x' }, { type: 'san', detail: 'y' }] }] });
    const [c] = (await res.json()).candidates;
    expect(c.sources).toEqual([{ type: 'san', detail: 'y' }]);
    expect(c).toMatchObject({ confidence: 'alta', rdap: { sameOwner: true } });
  });
});
