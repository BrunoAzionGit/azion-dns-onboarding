// Chaves RSA e codificações para as assinaturas do GCP (JWT RS256) e da OCI (HTTP Signature).
// O WebCrypto só importa PKCS#8; chaves OCI antigas vêm em PKCS#1 ("BEGIN RSA PRIVATE KEY"),
// então elas são embrulhadas num PrivateKeyInfo antes de importar.

const enc = new TextEncoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const base64Url = (data: Uint8Array | string) =>
  bytesToBase64(typeof data === 'string' ? enc.encode(data) : data).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Comprimento DER (forma curta ou longa).
function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  for (let v = n; v > 0; v >>= 8) out.unshift(v & 0xff);
  return [0x80 | out.length, ...out];
}
const der = (tag: number, body: Uint8Array) => Uint8Array.from([tag, ...derLength(body.length), ...body]);

// AlgorithmIdentifier { rsaEncryption (1.2.840.113549.1.1.1), NULL }
const RSA_ALGORITHM = Uint8Array.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);

/** PKCS#1 RSAPrivateKey → PKCS#8 PrivateKeyInfo. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = Uint8Array.from([0x02, 0x01, 0x00]);
  const key = der(0x04, pkcs1);
  return der(0x30, Uint8Array.from([...version, ...RSA_ALGORITHM, ...key]));
}

/** Importa uma chave privada RSA em PEM (PKCS#8 ou PKCS#1) para assinar com RSASSA-PKCS1-v1_5/SHA-256. */
export async function importRsaPrivateKey(pem: string): Promise<CryptoKey> {
  // Aceita "\n" literal (comum quando a chave é colada numa variável de ambiente de uma linha só).
  const text = pem.replace(/\\n/g, '\n');
  const m = text.match(/-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]+?)-----END \1-----/);
  if (!m) {
    if (/ENCRYPTED PRIVATE KEY|Proc-Type: 4,ENCRYPTED/.test(text)) throw new Error('Chave privada com senha não é suportada; exporte sem passphrase');
    throw new Error('Chave privada RSA inválida: esperado PEM "BEGIN PRIVATE KEY" ou "BEGIN RSA PRIVATE KEY"');
  }
  let bytes = base64ToBytes(m[2].replace(/\s+/g, ''));
  if (m[1] === 'RSA PRIVATE KEY') bytes = pkcs1ToPkcs8(bytes);
  return crypto.subtle.importKey('pkcs8', bytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

export async function rsaSign(key: CryptoKey, data: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(data)));
}

export async function sha256Base64(data: string): Promise<string> {
  return bytesToBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(data))));
}
