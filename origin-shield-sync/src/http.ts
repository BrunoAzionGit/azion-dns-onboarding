export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Erro de uma chamada a provedor. `provider` diz de onde veio e `code` traz o código do provedor, se houver. */
export class HttpError extends Error {
  provider: string;
  status: number;
  code: string;
  constructor(provider: string, status: number, message: string, code = '') {
    super(message);
    this.provider = provider;
    this.status = status;
    this.code = code;
  }
}
