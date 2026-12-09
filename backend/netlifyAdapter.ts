import { Buffer } from 'node:buffer';
import type { ApiResult } from './raffleApiCore.ts';

export interface NetlifyEvent {
  httpMethod?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
}

export interface NetlifyResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

export function jsonResponse(statusCode: number, payload: unknown): NetlifyResponse {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  };
}

export function getHeaderCaseInsensitive(
  headers: Record<string, string | undefined> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === 'string') {
      return v;
    }
  }
  return undefined;
}

export function getNetlifyClientIp(headers: Record<string, string | undefined> | undefined): string {
  const nfIp = getHeaderCaseInsensitive(headers, 'x-nf-client-connection-ip');
  if (nfIp) return nfIp.trim();
  const fwd = getHeaderCaseInsensitive(headers, 'x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  const clientIp = getHeaderCaseInsensitive(headers, 'client-ip');
  if (clientIp) return clientIp.trim();
  return 'unknown';
}

export function parseNetlifyJsonBody(event: NetlifyEvent): { ok: true; data: unknown } | { ok: false } {
  if (!event.body) {
    return { ok: true, data: {} };
  }
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    if (!raw.trim()) {
      return { ok: true, data: {} };
    }
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

export async function runNetlifyRoute(
  event: NetlifyEvent,
  expectedMethod: 'GET' | 'POST',
  executor: (ctx: {
    body: unknown;
    clientIp: string;
    authHeader?: string;
  }) => ApiResult | Promise<ApiResult>
): Promise<NetlifyResponse> {
  const method = (event.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...JSON_HEADERS,
        Allow: `${expectedMethod}, OPTIONS`,
      },
      body: '',
    };
  }

  if (method !== expectedMethod) {
    return jsonResponse(405, {
      error: `Método ${method} não permitido nesta rota. Utilize ${expectedMethod}.`,
    });
  }

  let parsedBody: unknown = {};
  if (method === 'POST') {
    const parsed = parseNetlifyJsonBody(event);
    if (!parsed.ok) {
      return jsonResponse(400, { error: 'Corpo da requisição JSON inválido.' });
    }
    parsedBody = parsed.data;
  }

  try {
    const result = await executor({
      body: parsedBody,
      clientIp: getNetlifyClientIp(event.headers),
      authHeader: getHeaderCaseInsensitive(event.headers, 'authorization'),
    });
    return jsonResponse(result.status, result.body);
  } catch (err) {
    console.error('Netlify function error:', err);
    return jsonResponse(500, {
      error: 'Erro interno ao processar requisição no servidor.',
    });
  }
}
