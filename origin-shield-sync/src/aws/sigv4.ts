// AWS Signature Version 4 com WebCrypto (disponível no runtime das Functions e no Node).
// https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html

export type AwsCredentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

const enc = new TextEncoder();

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256Hex(data: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(data)));
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}

const rfc3986 = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Devolve os headers a enviar (os recebidos + x-amz-date, token de sessão e Authorization). */
export async function signV4(
  req: { method: string; url: string; headers?: Record<string, string>; body?: string },
  opts: { region: string; service: string; credentials: AwsCredentials; now?: Date },
): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const amzDate = (opts.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const headers: Record<string, string> = { ...req.headers, 'x-amz-date': amzDate };
  if (opts.credentials.sessionToken) headers['x-amz-security-token'] = opts.credentials.sessionToken;

  const toSign: Record<string, string> = { host: url.host };
  for (const [k, v] of Object.entries(headers)) toSign[k.toLowerCase()] = v.trim().replace(/\s+/g, ' ');
  const names = Object.keys(toSign).sort();
  const signedHeaders = names.join(';');

  const query = [...url.searchParams]
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalRequest = [
    req.method.toUpperCase(),
    url.pathname || '/',
    query,
    names.map((n) => `${n}:${toSign[n]}\n`).join(''),
    signedHeaders,
    await sha256Hex(req.body ?? ''),
  ].join('\n');

  const scope = `${dateStamp}/${opts.region}/${opts.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join('\n');

  let key = await hmac(enc.encode(`AWS4${opts.credentials.secretAccessKey}`), dateStamp);
  key = await hmac(key, opts.region);
  key = await hmac(key, opts.service);
  key = await hmac(key, 'aws4_request');
  const signature = toHex(await hmac(key, stringToSign));

  headers.Authorization =
    `AWS4-HMAC-SHA256 Credential=${opts.credentials.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}
