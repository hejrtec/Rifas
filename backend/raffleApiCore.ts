import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';

export interface ApiResult<T = unknown> {
  status: number;
  body: T;
}

// --- Normalization & Cryptographic Helpers ---
export function normalizeFullName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeWhatsapp(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if ((digits.length === 11 || digits.length === 12) && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateAccessCode(): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

// --- Sliding-Window In-Memory Rate Limiter (Anti-Abuse & Anti-Bruteforce) ---
interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = rateBuckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    rateBuckets.set(key, bucket);
    return { allowed: false, retryAfterSec };
  }
  bucket.timestamps.push(now);
  rateBuckets.set(key, bucket);
  return { allowed: true, retryAfterSec: 0 };
}

// --- EMV Pix BR Code Generator (CRC16-CCITT) ---
function tlv(id: string, value: string): string {
  const len = Buffer.byteLength(value, 'utf8').toString().padStart(2, '0');
  return `${id}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function sanitizeAscii(text: string, maxLen: number): string {
  return (
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9\s.\-]/g, '')
      .trim()
      .slice(0, maxLen) || 'ILE ISOKAN'
  );
}

export function buildPixPayload(params: {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amount: number;
  txid: string;
}): string {
  const cleanKey = params.pixKey.trim();
  const cleanName = sanitizeAscii(params.merchantName, 25).toUpperCase();
  const cleanCity = sanitizeAscii(params.merchantCity, 15).toUpperCase();
  const cleanTxid = params.txid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || 'RIFAILE';

  const gui = tlv('00', 'br.gov.bcb.pix');
  const key = tlv('01', cleanKey);
  const merchantAccount = tlv('26', `${gui}${key}`);

  const parts = [
    tlv('00', '01'),
    merchantAccount,
    tlv('52', '0000'),
    tlv('53', '986'),
    params.amount > 0 ? tlv('54', params.amount.toFixed(2)) : '',
    tlv('58', 'BR'),
    tlv('59', cleanName),
    tlv('60', cleanCity),
    tlv('62', tlv('05', cleanTxid)),
  ].join('');

  const withCrcPrefix = `${parts}6304`;
  return `${withCrcPrefix}${crc16Ccitt(withCrcPrefix)}`;
}

// --- Route Domain Handlers ---
export function handleServerTime(): ApiResult<{ serverTimeMs: number }> {
  return {
    status: 200,
    body: { serverTimeMs: Date.now() },
  };
}

export function handleGuardReserve(body: unknown, clientIp: string): ApiResult {
  const limitResult = checkRateLimit(`reserve:${clientIp}`, 10, 5 * 60 * 1000);
  if (!limitResult.allowed) {
    return {
      status: 429,
      body: {
        error: `Muitas tentativas de reserva. Aguarde ${limitResult.retryAfterSec} segundos para tentar novamente.`,
      },
    };
  }

  const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const { fullName, whatsapp, numbers, existingAccessCode } = payload;

  if (typeof fullName !== 'string' || typeof whatsapp !== 'string' || !Array.isArray(numbers)) {
    return {
      status: 400,
      body: { error: 'Dados inválidos para reserva.' },
    };
  }

  const trimmedName = fullName.trim();
  const normalizedName = normalizeFullName(fullName);
  const normalizedPhone = normalizeWhatsapp(whatsapp);

  if (trimmedName.length < 5 || normalizedName.length < 5 || !normalizedName.includes(' ')) {
    return {
      status: 400,
      body: { error: 'Informe seu nome completo (nome e sobrenome, mínimo 5 letras).' },
    };
  }
  if (!/^[1-9][0-9]{9,10}$/.test(normalizedPhone)) {
    return {
      status: 400,
      body: { error: 'Informe um número de WhatsApp válido com DDD.' },
    };
  }
  if (numbers.length < 1 || numbers.length > 10) {
    return {
      status: 400,
      body: { error: 'Selecione entre 1 e 10 números por reserva.' },
    };
  }

  const cleanExistingCode =
    typeof existingAccessCode === 'string' && existingAccessCode.trim().length >= 6
      ? existingAccessCode.trim().toUpperCase().replace(/\s+/g, '')
      : null;

  const accessCode = cleanExistingCode ?? generateAccessCode();
  const normalizedCode = accessCode.replace(/[^A-Z0-9]/g, '');
  const accessCodeHash = sha256Hex(`${normalizedName}|${normalizedPhone}|${normalizedCode}`);
  const lookupHash = sha256Hex(`lookup|${normalizedName}|${normalizedPhone}|${normalizedCode}`);
  const reservationId = `res_${crypto.randomBytes(10).toString('hex')}`;

  // Lightweight anti-abuse Proof-of-Work verified by Firestore rules
  let nonceCounter = 0;
  let antiAbuseNonce = '0';
  while (nonceCounter < 200000) {
    const candidate = nonceCounter.toString(36);
    if (sha256Hex(`${reservationId}:${candidate}`).startsWith('000')) {
      antiAbuseNonce = candidate;
      break;
    }
    nonceCounter++;
  }

  return {
    status: 200,
    body: {
      reservationId,
      accessCode,
      accessCodeHash,
      lookupHash,
      antiAbuseNonce,
      fullNameNormalized: normalizedName,
      whatsappNormalized: normalizedPhone,
      serverTimeMs: Date.now(),
    },
  };
}

export function handleGuardLookup(body: unknown, clientIp: string): ApiResult {
  const limitResult = checkRateLimit(`lookup:${clientIp}`, 12, 5 * 60 * 1000);
  if (!limitResult.allowed) {
    return {
      status: 429,
      body: {
        error: `Limite de consultas atingido. Aguarde ${limitResult.retryAfterSec} segundos antes de consultar novamente.`,
      },
    };
  }

  const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const { fullName, whatsapp, accessCode } = payload;

  if (
    typeof fullName !== 'string' ||
    typeof whatsapp !== 'string' ||
    typeof accessCode !== 'string'
  ) {
    return {
      status: 400,
      body: { error: 'Informe nome completo, WhatsApp e código de acesso.' },
    };
  }

  const normalizedName = normalizeFullName(fullName);
  const normalizedPhone = normalizeWhatsapp(whatsapp);
  const normalizedCode = accessCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (
    normalizedName.length < 3 ||
    !/^[1-9][0-9]{9,10}$/.test(normalizedPhone) ||
    normalizedCode.length < 6
  ) {
    return {
      status: 400,
      body: {
        error: 'Dados incompletos. Verifique nome, WhatsApp com DDD e código de acesso.',
      },
    };
  }

  const accessCodeHash = sha256Hex(`${normalizedName}|${normalizedPhone}|${normalizedCode}`);
  const lookupHash = sha256Hex(`lookup|${normalizedName}|${normalizedPhone}|${normalizedCode}`);

  return {
    status: 200,
    body: {
      lookupHash,
      accessCodeHash,
      fullNameNormalized: normalizedName,
      whatsappNormalized: normalizedPhone,
      serverTimeMs: Date.now(),
    },
  };
}

export function handlePixPayload(body: unknown): ApiResult {
  const payloadData = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const { pixKey, merchantName, merchantCity, amount, txid } = payloadData;

  if (typeof pixKey !== 'string' || !pixKey.trim()) {
    return {
      status: 400,
      body: { error: 'Chave Pix não configurada.' },
    };
  }

  const numericAmount =
    typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : 0;

  const payload = buildPixPayload({
    pixKey,
    merchantName: typeof merchantName === 'string' ? merchantName : 'ILE ISOKAN',
    merchantCity: typeof merchantCity === 'string' ? merchantCity : 'SALVADOR',
    amount: numericAmount,
    txid: typeof txid === 'string' ? txid : 'RIFAILE',
  });

  return {
    status: 200,
    body: { payload },
  };
}
