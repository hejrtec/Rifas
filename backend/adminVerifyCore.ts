import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { ApiResult } from './raffleApiCore.ts';

function resolveFirebaseProjectId(): string {
  const envProjectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  if (typeof envProjectId === 'string' && envProjectId.trim() && envProjectId !== 'remixed-project-id') {
    return envProjectId.trim();
  }

  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', '..', 'firebase-applet-config.json'),
  ];

  for (const configPath of candidatePaths) {
    if (fs.existsSync(configPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: unknown };
        if (typeof raw.projectId === 'string' && raw.projectId !== 'remixed-project-id') {
          return raw.projectId;
        }
      } catch {
        // Continue fallback chain
      }
    }
  }

  return 'vernal-catfish-479910-d9';
}

function ensureFirebaseAdmin(): string {
  const projectId = resolveFirebaseProjectId();
  if (projectId && getApps().length === 0) {
    initializeApp({ projectId });
  }
  return projectId;
}

export async function handleAdminVerify(authHeader: string | undefined): Promise<ApiResult> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      status: 401,
      body: { error: 'Token de autenticação ausente.' },
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      status: 401,
      body: { error: 'Token de autenticação inválido.' },
    };
  }

  const projectId = ensureFirebaseAdmin();
  if (!projectId || getApps().length === 0) {
    return {
      status: 503,
      body: { error: 'Projeto Firebase não configurado no servidor.' },
    };
  }

  try {
    const decoded = await getAuth().verifyIdToken(token);
    return {
      status: 200,
      body: {
        uid: decoded.uid,
        email: decoded.email ?? null,
        emailVerified: Boolean(decoded.email_verified),
      },
    };
  } catch {
    return {
      status: 401,
      body: { error: 'Sessão administrativa inválida ou expirada.' },
    };
  }
}
