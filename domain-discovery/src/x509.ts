// Leitura mínima de certificado X.509 (DER): só o campo O (organização) do subject.
// Evita uma biblioteca de ASN.1 inteira no bundle da Function.

interface Tlv { tag: number; start: number; end: number; next: number }

function tlv(b: Uint8Array, off: number): Tlv {
  const tag = b[off];
  let len = b[off + 1];
  let start = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[off + 2 + i];
    start += n;
  }
  if (start + len > b.length) throw new Error('DER truncado');
  return { tag, start, end: start + len, next: start + len };
}

function children(b: Uint8Array, parent: Tlv): Tlv[] {
  const out: Tlv[] = [];
  for (let off = parent.start; off < parent.end; ) {
    const t = tlv(b, off);
    out.push(t);
    off = t.next;
  }
  return out;
}

function decodeString(b: Uint8Array, t: Tlv): string {
  const raw = b.subarray(t.start, t.end);
  if (t.tag === 0x1e) {
    // BMPString: UTF-16 big endian
    let s = '';
    for (let i = 0; i + 1 < raw.length; i += 2) s += String.fromCharCode((raw[i] << 8) | raw[i + 1]);
    return s;
  }
  if (t.tag === 0x14) return String.fromCharCode(...raw); // T61String, tratado como Latin-1
  return new TextDecoder().decode(raw); // UTF8String, PrintableString, IA5String
}

export function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const OID_O = [0x55, 0x04, 0x0a]; // 2.5.4.10 organizationName

/** Organizações (O=) do subject. Certificados DV não têm O, e a função devolve []. */
export function subjectOrganizations(der: Uint8Array): string[] {
  const cert = tlv(der, 0);
  const tbs = children(der, cert)[0];
  const fields = children(der, tbs);
  // tbsCertificate: [0] version (opcional), serial, signature, issuer, validity, subject, …
  const subject = fields[fields[0].tag === 0xa0 ? 5 : 4];
  const orgs: string[] = [];
  for (const set of children(der, subject)) {
    for (const atv of children(der, set)) {
      const [oid, value] = children(der, atv);
      const o = der.subarray(oid.start, oid.end);
      if (o.length === 3 && o.every((x, i) => x === OID_O[i])) orgs.push(decodeString(der, value).trim());
    }
  }
  return orgs.filter(Boolean);
}
