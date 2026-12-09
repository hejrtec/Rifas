import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const PORT = 3000;
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '64kb' }));

// Load public Firebase config strictly for projectId (verifyIdToken needs no IAM)
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
let firebaseProjectId = '';
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
    if (typeof raw.projectId === 'string' && raw.projectId !== 'remixed-project-id') {
      firebaseProjectId = raw.projectId;
    }
  } catch {
    // Ignore malformed config during initial boot
  }
}

if (firebaseProjectId && getApps().length === 0) {
  initializeApp({ projectId: firebaseProjectId });
}

// --- Normalization & Cryptographic Helpers ---
function normalizeFullName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeWhatsapp(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  return digits;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function generateAccessCode(): string {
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

function checkRateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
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

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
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
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s.\-]/g, '')
    .trim()
    .slice(0, maxLen) || 'ILE ISOKAN';
}

function buildPixPayload(params: {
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

// --- API Routes ---
app.get('/api/server-time', (_req: Request, res: Response) => {
  res.json({ serverTimeMs: Date.now() });
});

app.post('/api/guard/reserve', (req: Request, res: Response) => {
  const ip = getClientIp(req);
  const limitResult = checkRateLimit(`reserve:${ip}`, 10, 5 * 60 * 1000);
  if (!limitResult.allowed) {
    res.status(429).json({
      error: `Muitas tentativas de reserva. Aguarde ${limitResult.retryAfterSec} segundos para tentar novamente.`,
    });
    return;
  }

  const { fullName, whatsapp, numbers, existingAccessCode } = req.body ?? {};
  if (typeof fullName !== 'string' || typeof whatsapp !== 'string' || !Array.isArray(numbers)) {
    res.status(400).json({ error: 'Dados inválidos para reserva.' });
    return;
  }

  const normalizedName = normalizeFullName(fullName);
  const normalizedPhone = normalizeWhatsapp(whatsapp);

  if (normalizedName.length < 3 || !normalizedName.includes(' ')) {
    res.status(400).json({ error: 'Informe seu nome completo (nome e sobrenome).' });
    return;
  }
  if (normalizedPhone.length < 10 || normalizedPhone.length > 11) {
    res.status(400).json({ error: 'Informe um número de WhatsApp válido com DDD.' });
    return;
  }
  if (numbers.length < 1 || numbers.length > 10) {
    res.status(400).json({ error: 'Selecione entre 1 e 10 números por reserva.' });
    return;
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

  // Compute lightweight anti-abuse Proof-of-Work verified by Firestore rules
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

  res.json({
    reservationId,
    accessCode,
    accessCodeHash,
    lookupHash,
    antiAbuseNonce,
    fullNameNormalized: normalizedName,
    whatsappNormalized: normalizedPhone,
    serverTimeMs: Date.now(),
  });
});

app.post('/api/guard/lookup', (req: Request, res: Response) => {
  const ip = getClientIp(req);
  const limitResult = checkRateLimit(`lookup:${ip}`, 12, 5 * 60 * 1000);
  if (!limitResult.allowed) {
    res.status(429).json({
      error: `Limite de consultas atingido. Aguarde ${limitResult.retryAfterSec} segundos antes de consultar novamente.`,
    });
    return;
  }

  const { fullName, whatsapp, accessCode } = req.body ?? {};
  if (typeof fullName !== 'string' || typeof whatsapp !== 'string' || typeof accessCode !== 'string') {
    res.status(400).json({ error: 'Informe nome completo, WhatsApp e código de acesso.' });
    return;
  }

  const normalizedName = normalizeFullName(fullName);
  const normalizedPhone = normalizeWhatsapp(whatsapp);
  const normalizedCode = accessCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (normalizedName.length < 3 || normalizedPhone.length < 10 || normalizedCode.length < 6) {
    res.status(400).json({ error: 'Dados incompletos. Verifique nome, WhatsApp com DDD e código de acesso.' });
    return;
  }

  const accessCodeHash = sha256Hex(`${normalizedName}|${normalizedPhone}|${normalizedCode}`);
  const lookupHash = sha256Hex(`lookup|${normalizedName}|${normalizedPhone}|${normalizedCode}`);
  res.json({
    lookupHash,
    accessCodeHash,
    fullNameNormalized: normalizedName,
    whatsappNormalized: normalizedPhone,
    serverTimeMs: Date.now(),
  });
});

app.post('/api/pix/payload', (req: Request, res: Response) => {
  const { pixKey, merchantName, merchantCity, amount, txid } = req.body ?? {};
  if (typeof pixKey !== 'string' || !pixKey.trim()) {
    res.status(400).json({ error: 'Chave Pix não configurada.' });
    return;
  }
  const numericAmount = typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : 0;
  const payload = buildPixPayload({
    pixKey,
    merchantName: typeof merchantName === 'string' ? merchantName : 'ILE ISOKAN',
    merchantCity: typeof merchantCity === 'string' ? merchantCity : 'SALVADOR',
    amount: numericAmount,
    txid: typeof txid === 'string' ? txid : 'RIFAILE',
  });
  res.json({ payload });
});

app.post('/api/admin/verify', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token de autenticação ausente.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!firebaseProjectId || getApps().length === 0) {
    res.status(503).json({ error: 'Projeto Firebase não configurado no servidor.' });
    return;
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    res.json({
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: Boolean(decoded.email_verified),
    });
  } catch {
    res.status(401).json({ error: 'Sessão administrativa inválida ou expirada.' });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Rifa Solidária – Ilê Ìṣọ̀kan ativa na porta ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor:', err);
  process.exit(1);
});
