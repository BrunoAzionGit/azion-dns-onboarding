import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseBind, parseCsv, parseRoute53Csv, parseTtl, parseZoneFile } from '../src/lib/parsers.js';

const fixture = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

describe('parseTtl', () => {
  it('aceita segundos e unidades BIND', () => {
    expect(parseTtl('3600')).toBe(3600);
    expect(parseTtl('1h')).toBe(3600);
    expect(parseTtl('1d2h')).toBe(93600);
    expect(parseTtl('1W')).toBe(604800);
    expect(parseTtl('abc')).toBeNull();
    expect(parseTtl('A')).toBeNull();
  });
});

describe('parseBind', () => {
  it('lê o export da Cloudflare com flag de proxy', () => {
    const { records, warnings, origin } = parseZoneFile(fixture('example.com.cloudflare.txt'), 'cloudflare');
    expect(warnings).toEqual([]);
    expect(origin).toBe('example.com');
    expect(records).toHaveLength(14);

    const soa = records.find((r) => r.type === 'SOA');
    expect(soa.name).toBe('example.com'); // dono sem ponto final no export
    expect(soa.value).toBe('ns1.example-dns.net. hostmaster.example.com. 2026102101 10000 2400 604800 3600');

    const www = records.find((r) => r.name === 'www.example.com');
    expect(www).toMatchObject({ type: 'CNAME', value: 'origin-lb.example.net.', proxied: true });
    expect(www.ttl).toBe(300); // TTL 1 (automático) da Cloudflare
    expect(records.find((r) => r.name === 'mail.example.com').proxied).toBe(false);
    expect(records.find((r) => r.type === 'MX').proxied).toBeNull();

    const dkim = records.find((r) => r.name === 's1._domainkey.example.com');
    expect(dkim.value).toBe('"k=rsa; p=MIIBIjANBgkqh" "kiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA"');
  });

  it('resolve nomes relativos, @, herança de nome e $TTL', () => {
    const zone = [
      '$ORIGIN example.org.',
      '$TTL 1h',
      '@ IN A 203.0.113.1',
      '  IN MX 10 mail',
      'www 300 CNAME @',
      'shop IN 600 CNAME shops.example.net.',
      'txt TXT "a;b" ; comentário com ; dentro',
      '_sip._tcp SRV 10 60 5060 sip',
    ].join('\n');
    const { records } = parseBind(zone);
    expect(records).toEqual([
      expect.objectContaining({ name: 'example.org', type: 'A', ttl: 3600, value: '203.0.113.1' }),
      expect.objectContaining({ name: 'example.org', type: 'MX', value: '10 mail.example.org.' }),
      expect.objectContaining({ name: 'www.example.org', type: 'CNAME', ttl: 300, value: 'example.org.' }),
      expect.objectContaining({ name: 'shop.example.org', ttl: 600, value: 'shops.example.net.' }),
      expect.objectContaining({ name: 'txt.example.org', type: 'TXT', value: '"a;b"' }),
      expect.objectContaining({ name: '_sip._tcp.example.org', type: 'SRV', value: '10 60 5060 sip.example.org.' }),
    ]);
  });

  it('usa a origem informada quando o arquivo não tem $ORIGIN', () => {
    const { records } = parseBind('www IN A 192.0.2.1', { origin: 'example.com.' });
    expect(records[0].name).toBe('www.example.com');
  });

  it('avisa sobre linhas inválidas sem abortar', () => {
    const { records, warnings } = parseBind('$ORIGIN a.com.\nfoo IN BOGUS x\nbar IN A 192.0.2.9');
    expect(records).toHaveLength(1);
    expect(warnings[0].line).toBe(2);
  });
});

describe('parseRoute53Csv', () => {
  it('lê o CSV do console com alias, multivalor e wildcard', () => {
    const { records, warnings, origin } = parseRoute53Csv(fixture('example.com.route53.csv'));
    expect(origin).toBe('example.com');
    expect(warnings.map((w) => w.message)).toEqual([expect.stringContaining('Alias AAAA')]);

    expect(records.filter((r) => r.type === 'NS').map((r) => r.value)).toEqual([
      'ns-1.awsdns-01.org.',
      'ns-2.awsdns-02.com.',
    ]);
    expect(records.find((r) => r.name === 'www.example.com')).toMatchObject({
      type: 'CNAME',
      alias: true,
      value: 'dualstack.my-elb-123.us-east-1.elb.amazonaws.com.',
    });
    expect(records.filter((r) => r.type === 'MX')).toHaveLength(2);
    expect(records.find((r) => r.type === 'TXT').value).toBe('"v=spf1 include:_spf.example.net ~all"');
    expect(records.find((r) => r.name === '*.example.com')).toMatchObject({ type: 'CNAME', value: 'www.example.com.' });
  });

  it('parseCsv trata aspas escapadas e quebras de linha', () => {
    expect(parseCsv('a,"b ""c""","d\ne"\n1,2,3')).toEqual([
      ['a', 'b "c"', 'd\ne'],
      ['1', '2', '3'],
    ]);
  });
});
