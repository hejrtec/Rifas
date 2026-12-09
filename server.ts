import path from 'node:path';
import process from 'node:process';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { handleAdminVerify } from './backend/adminVerifyCore.ts';
import {
  handleGuardLookup,
  handleGuardReserve,
  handlePixPayload,
  handleServerTime,
} from './backend/raffleApiCore.ts';

const PORT = 3000;
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '64kb' }));

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

// --- API Routes ---
app.get('/api/server-time', (_req: Request, res: Response) => {
  const result = handleServerTime();
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
});

app.post('/api/guard/reserve', (req: Request, res: Response) => {
  const result = handleGuardReserve(req.body, getClientIp(req));
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
});

app.post('/api/guard/lookup', (req: Request, res: Response) => {
  const result = handleGuardLookup(req.body, getClientIp(req));
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
});

app.post('/api/pix/payload', (req: Request, res: Response) => {
  const result = handlePixPayload(req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
});

app.post('/api/admin/verify', async (req: Request, res: Response) => {
  const result = await handleAdminVerify(req.headers.authorization);
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
});

app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Rota de API não encontrada.' });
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
