import {
  addDoc,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { fetchApiJson } from '../lib/apiClient';
import { DEFAULT_CAMPAIGN_CONFIG } from '../lib/defaultCampaign';
import { validateAndBuildDrawWinners } from '../lib/drawValidation';
import {
  extractVerifiedPaidCodes,
  formatPaidNumbersCommaList,
  type EligibleNumbersReport,
} from '../lib/eligibleNumbers';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  CampaignConfig,
  CampaignImageDoc,
  CampaignImageId,
  DrawResult,
  LookupReservationEntry,
  ParticipantLookup,
  PixKeyType,
  RaffleNumber,
  Reservation,
} from '../types/raffle';

export async function fetchServerTimeMs(): Promise<number> {
  const data = await fetchApiJson<{ serverTimeMs: number }>(
    '/api/server-time',
    undefined,
    'Falha ao obter horário do servidor.'
  );
  return data.serverTimeMs;
}

const VALID_PIX_TYPES: PixKeyType[] = ['cpf', 'cnpj', 'email', 'phone', 'random'];

function normalizeInstagramUrl(rawUrl: string | undefined, handle: string | undefined): string {
  const trimmed = (rawUrl || '').trim();
  if (trimmed) {
    if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 500);
    if (trimmed.startsWith('@')) {
      return `https://instagram.com/${trimmed.slice(1)}`.slice(0, 500);
    }
    if (trimmed.includes('instagram.com')) {
      return `https://${trimmed.replace(/^\/+/, '')}`.slice(0, 500);
    }
    return `https://instagram.com/${trimmed.replace(/^@/, '')}`.slice(0, 500);
  }
  const cleanHandle = (handle || '').trim().replace(/^@/, '');
  return cleanHandle ? `https://instagram.com/${cleanHandle}`.slice(0, 500) : '';
}

export function sanitizeCampaignPayload(
  config: CampaignConfig,
  numbersInitialized: boolean
): Omit<CampaignConfig, 'updatedAt' | 'updatedByEmail'> {
  const title = (config.title || '').trim();
  if (title.length < 3 || title.length > 120) {
    throw new Error('O nome da rifa deve ter entre 3 e 120 caracteres.');
  }
  const ticketPrice = Number(config.ticketPrice);
  if (!Number.isFinite(ticketPrice) || ticketPrice <= 0 || ticketPrice > 10000) {
    throw new Error('Informe um valor individual válido entre R$ 0,01 e R$ 10.000,00.');
  }
  const pixMerchantName = (config.pixMerchantName || '').trim().slice(0, 40);
  if (!pixMerchantName) {
    throw new Error('Informe o nome do beneficiário do Pix (máximo 40 caracteres).');
  }
  const pixMerchantCity = (config.pixMerchantCity || '').trim().slice(0, 30);
  if (!pixMerchantCity) {
    throw new Error('Informe a cidade do beneficiário do Pix (máximo 30 caracteres).');
  }
  const pixKey = (config.pixKey || '').trim().slice(0, 140);
  if (!pixKey) {
    throw new Error('Informe a chave Pix da campanha.');
  }

  const pixKeyType: PixKeyType = VALID_PIX_TYPES.includes(config.pixKeyType as PixKeyType)
    ? (config.pixKeyType as PixKeyType)
    : 'email';

  const prizes: CampaignConfig['prizes'] = [
    {
      rank: 1,
      title: (config.prizes?.[0]?.title || '').trim().slice(0, 200),
      description: (config.prizes?.[0]?.description || '').trim().slice(0, 1000),
      imageUrl: (config.prizes?.[0]?.imageUrl || '').trim().slice(0, 2000),
    },
    {
      rank: 2,
      title: (config.prizes?.[1]?.title || '').trim().slice(0, 200),
      description: (config.prizes?.[1]?.description || '').trim().slice(0, 1000),
      imageUrl: (config.prizes?.[1]?.imageUrl || '').trim().slice(0, 2000),
    },
    {
      rank: 3,
      title: (config.prizes?.[2]?.title || '').trim().slice(0, 200),
      description: (config.prizes?.[2]?.description || '').trim().slice(0, 1000),
      imageUrl: (config.prizes?.[2]?.imageUrl || '').trim().slice(0, 2000),
    },
    {
      rank: 4,
      title: (config.prizes?.[3]?.title ?? DEFAULT_CAMPAIGN_CONFIG.prizes[3].title)
        .trim()
        .slice(0, 200),
      description: (
        config.prizes?.[3]?.description ?? DEFAULT_CAMPAIGN_CONFIG.prizes[3].description
      )
        .trim()
        .slice(0, 1000),
      imageUrl: (config.prizes?.[3]?.imageUrl || '').trim().slice(0, 2000),
    },
  ];

  const instagramHandle = (config.instagramHandle || '').trim().slice(0, 100);
  const instagramUrl = normalizeInstagramUrl(config.instagramUrl, instagramHandle);

  return {
    title,
    purpose: (config.purpose || '').trim().slice(0, 500),
    subtitle: (config.subtitle || '').trim().slice(0, 500),
    logoUrl: (config.logoUrl || '').trim().slice(0, 2000),
    ticketPrice: Number(ticketPrice.toFixed(2)),
    pixKey,
    pixKeyType,
    pixMerchantName,
    pixMerchantCity,
    drawDateTimeIso: (config.drawDateTimeIso || '').trim().slice(0, 40),
    instagramHandle,
    instagramUrl,
    regulationText: (config.regulationText || '').trim().slice(0, 6000),
    drawMethodText: (config.drawMethodText || '').trim().slice(0, 600),
    prizes,
    demoMode: Boolean(config.demoMode),
    legalCompliance: {
      regulationsApproved: Boolean(config.legalCompliance?.regulationsApproved),
      bankAccountValidated: Boolean(config.legalCompliance?.bankAccountValidated),
      legalAuthorizationConfirmed: Boolean(config.legalCompliance?.legalAuthorizationConfirmed),
      authorizationReference: (config.legalCompliance?.authorizationReference || '').trim().slice(0, 200),
    },
    campaignClosed: Boolean(config.campaignClosed),
    numbersInitialized,
  };
}

export async function initializeCampaignInCloud(admin: {
  uid: string;
  email: string;
  name?: string | null;
}): Promise<void> {
  try {
    const campaignRef = doc(db, 'campaigns', 'main');
    const [existingCampSnap, firstNumSnap] = await Promise.all([
      getDocFromServer(campaignRef),
      getDocFromServer(doc(db, 'raffleNumbers', '001')),
    ]);

    if (firstNumSnap.exists() || (existingCampSnap.exists() && existingCampSnap.data()?.numbersInitialized)) {
      throw new Error(
        'A grade oficial de 200 números já foi inicializada na nuvem. Nenhuma reserva ou número foi alterado.'
      );
    }

    const existingConfig = existingCampSnap.exists()
      ? (existingCampSnap.data() as CampaignConfig)
      : DEFAULT_CAMPAIGN_CONFIG;

    const cleanCampaign = sanitizeCampaignPayload(existingConfig, true);

    const batch = writeBatch(db);
    const adminRef = doc(db, 'admins', admin.uid);
    batch.set(
      adminRef,
      {
        uid: admin.uid,
        email: admin.email,
        name: admin.name || admin.email.split('@')[0] || 'Administrador',
        role: 'admin',
        createdAt: serverTimestamp(),
      },
      { merge: false }
    );

    batch.set(campaignRef, {
      ...cleanCampaign,
      numbersInitialized: true,
      updatedAt: serverTimestamp(),
      updatedByEmail: admin.email,
    });

    for (let i = 1; i <= 200; i++) {
      const code = String(i).padStart(3, '0');
      const numRef = doc(db, 'raffleNumbers', code);
      batch.set(numRef, {
        number: i,
        code,
        status: 'available',
        reservationId: null,
        reservedAt: null,
        reservedUntil: null,
        updatedAt: serverTimestamp(),
      });
    }

    const logRef = doc(collection(db, 'auditLogs'));
    batch.set(logRef, {
      action: 'CAMPAIGN_INITIALIZED',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: 'campaigns/main',
      details: 'Campanha inicializada na nuvem com 200 números (001 a 200).',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'campaigns/main');
  }
}

interface ClearedReservationsSummary {
  deletedReservations: number;
  paidReservationsCount: number;
  paidNumbersCount: number;
  totalPaidRevenue: number;
}

async function clearAllReservationsAndLookupsFromServer(): Promise<ClearedReservationsSummary> {
  let deletedReservations = 0;
  let paidReservationsCount = 0;
  let paidNumbersCount = 0;
  let totalPaidRevenue = 0;

  while (true) {
    const snap = await getDocsFromServer(
      query(collection(db, 'reservations'), limit(150))
    );
    if (snap.empty) break;

    const batch = writeBatch(db);
    const seenLookups = new Set<string>();

    for (const resDoc of snap.docs) {
      const data = resDoc.data() as Reservation;
      deletedReservations += 1;
      if (data.status === 'paid') {
        paidReservationsCount += 1;
        paidNumbersCount += Array.isArray(data.numbers) ? data.numbers.length : 0;
        totalPaidRevenue += Number(data.totalAmount || 0);
      }

      batch.delete(resDoc.ref);
      if (
        typeof data.lookupHash === 'string' &&
        /^[a-f0-9]{64}$/.test(data.lookupHash) &&
        !seenLookups.has(data.lookupHash)
      ) {
        seenLookups.add(data.lookupHash);
        batch.delete(doc(db, 'participantLookups', data.lookupHash));
      }
    }

    await batch.commit();
    if (snap.size < 150) break;
  }

  return {
    deletedReservations,
    paidReservationsCount,
    paidNumbersCount,
    totalPaidRevenue: Number(totalPaidRevenue.toFixed(2)),
  };
}

export async function resetDemoNumbersInCloud(admin: {
  uid: string;
  email: string;
}): Promise<ClearedReservationsSummary> {
  try {
    const campaignRef = doc(db, 'campaigns', 'main');
    const drawRef = doc(db, 'drawResults', 'main');
    const [campSnap, drawSnap] = await Promise.all([
      getDocFromServer(campaignRef),
      getDocFromServer(drawRef),
    ]);

    const existingConfig = campSnap.exists()
      ? (campSnap.data() as CampaignConfig)
      : DEFAULT_CAMPAIGN_CONFIG;

    if (!existingConfig.demoMode) {
      throw new Error(
        'O reinício rápido de demonstração só está disponível no Modo Demonstração. Para iniciar uma nova rifa oficial, utilize "Iniciar nova rifa".'
      );
    }

    const cleared = await clearAllReservationsAndLookupsFromServer();
    const cleanCampaign = sanitizeCampaignPayload(
      { ...existingConfig, campaignClosed: false },
      true
    );

    const batch = writeBatch(db);
    for (let i = 1; i <= 200; i++) {
      const code = String(i).padStart(3, '0');
      const numRef = doc(db, 'raffleNumbers', code);
      batch.set(numRef, {
        number: i,
        code,
        status: 'available',
        reservationId: null,
        reservedAt: null,
        reservedUntil: null,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(campaignRef, {
      ...cleanCampaign,
      updatedAt: serverTimestamp(),
      updatedByEmail: admin.email,
    });

    if (drawSnap.exists()) {
      batch.delete(drawRef);
    }

    const logRef = doc(collection(db, 'auditLogs'));
    batch.set(logRef, {
      action: 'DEMO_RESET',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: 'raffleNumbers',
      details: `Grade demo reiniciada: 200 números disponíveis, ${cleared.deletedReservations} reserva(s) e valores de demonstração zerados.`.slice(
        0,
        600
      ),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return cleared;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'raffleNumbers');
  }
}

export interface StartNewRaffleResult {
  deletedReservations: number;
  previousPaidNumbers: number;
  previousConfirmedRevenue: number;
  previousWinnersSummary: string;
}

export async function startNewRaffleInCloud(params: {
  admin: { uid: string; email: string };
  auditConfirmed: boolean;
  nextTitle?: string;
  nextPurpose?: string;
}): Promise<StartNewRaffleResult> {
  if (!params.auditConfirmed) {
    throw new Error(
      'Marque a confirmação de auditoria (OK na auditoria) antes de iniciar uma nova rifa.'
    );
  }

  try {
    const campaignRef = doc(db, 'campaigns', 'main');
    const drawRef = doc(db, 'drawResults', 'main');
    const [campSnap, drawSnap] = await Promise.all([
      getDocFromServer(campaignRef),
      getDocFromServer(drawRef),
    ]);

    if (!drawSnap.exists()) {
      throw new Error(
        'Para iniciar uma nova rifa, é necessário registrar primeiro os 3 números sorteados na aba Apuração e Resultados.'
      );
    }

    const drawData = drawSnap.data() as DrawResult;
    if (!drawData.published || !Array.isArray(drawData.winners) || drawData.winners.length < 3) {
      throw new Error(
        'Para iniciar uma nova rifa, é necessário concluir primeiro a apuração oficial com os números sorteados.'
      );
    }

    const previousWinnersSummary = drawData.winners
      .map((w) => `${w.rank}º=${w.winningNumber}`)
      .join(', ');

    const cleared = await clearAllReservationsAndLookupsFromServer();

    const existingConfig = campSnap.exists()
      ? (campSnap.data() as CampaignConfig)
      : DEFAULT_CAMPAIGN_CONFIG;

    const candidateConfig: CampaignConfig = {
      ...existingConfig,
      ...(params.nextTitle?.trim() ? { title: params.nextTitle.trim() } : {}),
      ...(params.nextPurpose !== undefined ? { purpose: params.nextPurpose.trim() } : {}),
      campaignClosed: false,
      numbersInitialized: true,
    };
    const cleanCampaign = sanitizeCampaignPayload(candidateConfig, true);

    const batch = writeBatch(db);
    for (let i = 1; i <= 200; i++) {
      const code = String(i).padStart(3, '0');
      const numRef = doc(db, 'raffleNumbers', code);
      batch.set(numRef, {
        number: i,
        code,
        status: 'available',
        reservationId: null,
        reservedAt: null,
        reservedUntil: null,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(campaignRef, {
      ...cleanCampaign,
      updatedAt: serverTimestamp(),
      updatedByEmail: params.admin.email,
    });

    batch.delete(drawRef);

    const logRef = doc(collection(db, 'auditLogs'));
    const auditDetails = `Nova rifa iniciada após encerramento, OK na auditoria e apuração da anterior (${previousWinnersSummary}${drawData.methodReference ? ` · Ref.: ${drawData.methodReference}` : ''}). Zerados ${cleared.deletedReservations} registros, ${cleared.paidNumbersCount} número(s) pago(s) e R$ ${cleared.totalPaidRevenue.toFixed(2)} confirmados.`.slice(
      0,
      600
    );

    batch.set(logRef, {
      action: 'NEW_RAFFLE_STARTED',
      actorUid: params.admin.uid,
      actorEmail: params.admin.email,
      targetId: 'campaigns/main',
      details: auditDetails,
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      deletedReservations: cleared.deletedReservations,
      previousPaidNumbers: cleared.paidNumbersCount,
      previousConfirmedRevenue: cleared.totalPaidRevenue,
      previousWinnersSummary,
    };
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'campaigns/main');
  }
}

export interface ReserveNumbersResult {
  reservationId: string;
  accessCode: string;
  accessCodeHash: string;
  lookupHash: string;
  numbers: string[];
  totalAmount: number;
  reservedAtIso: string;
  reservedUntilIso: string;
}

export async function reserveNumbersAtomic(params: {
  fullName: string;
  whatsapp: string;
  numbers: string[];
  existingAccessCode?: string;
}): Promise<ReserveNumbersResult> {
  const guardData = await fetchApiJson<{
    reservationId: string;
    accessCode: string;
    accessCodeHash: string;
    lookupHash: string;
    antiAbuseNonce: string;
    fullNameNormalized: string;
    whatsappNormalized: string;
    serverTimeMs: number;
  }>(
    '/api/guard/reserve',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    'Não foi possível validar sua reserva.'
  );

  const {
    reservationId,
    accessCode,
    accessCodeHash,
    lookupHash,
    antiAbuseNonce,
    fullNameNormalized,
    whatsappNormalized,
    serverTimeMs,
  } = guardData;

  const reservedUntilMs = serverTimeMs + 48 * 60 * 60 * 1000;
  const reservedUntilTs = Timestamp.fromMillis(reservedUntilMs);
  const reservedAtIso = new Date(serverTimeMs).toISOString();
  const reservedUntilIso = new Date(reservedUntilMs).toISOString();
  const sortedNumbers = [...params.numbers].sort();

  let computedTotal = 0;

  try {
    await runTransaction(db, async (tx) => {
      const campaignRef = doc(db, 'campaigns', 'main');
      const campaignSnap = await tx.get(campaignRef);
      if (!campaignSnap.exists()) {
        throw new Error('A campanha ainda não foi inicializada pelo administrador.');
      }
      const campaign = campaignSnap.data() as CampaignConfig;
      if (campaign.campaignClosed) {
        throw new Error('As participações desta campanha já foram encerradas.');
      }

      const numberRefs = sortedNumbers.map((code) => doc(db, 'raffleNumbers', code));
      const numberSnaps = await Promise.all(numberRefs.map((r) => tx.get(r)));
      const lookupRef = doc(db, 'participantLookups', lookupHash);
      const lookupSnap = await tx.get(lookupRef);

      for (let i = 0; i < numberSnaps.length; i++) {
        const snap = numberSnaps[i];
        const code = sortedNumbers[i];
        if (!snap.exists()) {
          throw new Error(`Número ${code} não encontrado na grade oficial.`);
        }
        const data = snap.data() as RaffleNumber;
        const isExpiredReservation =
          data.status === 'reserved' &&
          data.reservedUntil != null &&
          data.reservedUntil.toMillis() < serverTimeMs;

        if (data.status !== 'available' && !isExpiredReservation) {
          throw new Error(
            `O número ${code} acabou de ser selecionado por outro participante. Escolha outro número.`
          );
        }
      }

      computedTotal = Number((sortedNumbers.length * campaign.ticketPrice).toFixed(2));

      const resRef = doc(db, 'reservations', reservationId);
      tx.set(resRef, {
        reservationId,
        numbers: sortedNumbers,
        fullName: params.fullName.trim(),
        fullNameNormalized,
        whatsappDisplay: params.whatsapp.trim(),
        whatsappNormalized,
        accessCodeHash,
        paymentProofHash: null,
        lookupHash,
        antiAbuseNonce,
        totalAmount: computedTotal,
        status: 'reserved',
        paymentDeclaredAt: null,
        confirmedAt: null,
        confirmedByUid: null,
        confirmedByEmail: null,
        cancelledAt: null,
        cancelledByUid: null,
        cancelReason: null,
        reservedAt: serverTimestamp(),
        reservedUntil: reservedUntilTs,
        updatedAt: serverTimestamp(),
      });

      for (const numRef of numberRefs) {
        tx.update(numRef, {
          status: 'reserved',
          reservationId,
          reservedAt: serverTimestamp(),
          reservedUntil: reservedUntilTs,
          updatedAt: serverTimestamp(),
        });
      }

      const newLookupEntry: LookupReservationEntry = {
        reservationId,
        numbers: sortedNumbers,
        totalAmount: computedTotal,
        status: 'reserved',
        reservedAtIso,
        reservedUntilIso,
        paymentDeclaredAtIso: null,
        confirmedAtIso: null,
      };

      if (lookupSnap.exists()) {
        const existingLookup = lookupSnap.data() as ParticipantLookup;
        const merged = [...existingLookup.reservations, newLookupEntry].slice(-50);
        tx.update(lookupRef, {
          reservations: merged,
          paymentProofHash: accessCodeHash,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(lookupRef, {
          lookupHash,
          accessCodeHash,
          paymentProofHash: null,
          participantLabel: params.fullName.trim(),
          reservations: [newLookupEntry],
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `reservations/${reservationId}`);
  }

  return {
    reservationId,
    accessCode,
    accessCodeHash,
    lookupHash,
    numbers: sortedNumbers,
    totalAmount: computedTotal,
    reservedAtIso,
    reservedUntilIso,
  };
}

export async function declarePaymentAtomic(params: {
  reservationId: string;
  lookupHash: string;
  accessCodeHash: string;
  numbers: string[];
}): Promise<void> {
  const nowIso = new Date(await fetchServerTimeMs().catch(() => Date.now())).toISOString();

  try {
    await runTransaction(db, async (tx) => {
      const numberRefs = params.numbers.map((c) => doc(db, 'raffleNumbers', c));
      const numberSnaps = await Promise.all(numberRefs.map((r) => tx.get(r)));
      const lookupRef = doc(db, 'participantLookups', params.lookupHash);
      const lookupSnap = await tx.get(lookupRef);

      for (let i = 0; i < numberSnaps.length; i++) {
        const snap = numberSnaps[i];
        const code = params.numbers[i];
        if (!snap.exists()) {
          throw new Error(`Número ${code} não encontrado.`);
        }
        const data = snap.data() as RaffleNumber;
        if (data.reservationId !== params.reservationId || data.status !== 'reserved') {
          throw new Error(
            `O número ${code} não está mais em reserva pendente (status atual: ${data.status}).`
          );
        }
      }

      const resRef = doc(db, 'reservations', params.reservationId);
      tx.update(resRef, {
        status: 'pending_review',
        paymentDeclaredAt: serverTimestamp(),
        paymentProofHash: params.accessCodeHash,
        updatedAt: serverTimestamp(),
      });

      for (const numRef of numberRefs) {
        tx.update(numRef, {
          status: 'pending_review',
          updatedAt: serverTimestamp(),
        });
      }

      if (lookupSnap.exists()) {
        const lookupData = lookupSnap.data() as ParticipantLookup;
        const updatedEntries = lookupData.reservations.map((entry) =>
          entry.reservationId === params.reservationId
            ? {
                ...entry,
                status: 'pending_review' as const,
                paymentDeclaredAtIso: nowIso,
              }
            : entry
        );
        tx.update(lookupRef, {
          reservations: updatedEntries,
          paymentProofHash: params.accessCodeHash,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `reservations/${params.reservationId}`);
  }
}

export async function lookupParticipantReservations(params: {
  fullName: string;
  whatsapp: string;
  accessCode: string;
}): Promise<{ lookup: ParticipantLookup; accessCodeHash: string; serverTimeMs: number }> {
  const { lookupHash, accessCodeHash, serverTimeMs } = await fetchApiJson<{
    lookupHash: string;
    accessCodeHash: string;
    serverTimeMs: number;
  }>(
    '/api/guard/lookup',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    'Não foi possível validar os dados da consulta.'
  );

  try {
    const snap = await getDocFromServer(doc(db, 'participantLookups', lookupHash));
    if (!snap.exists()) {
      throw new Error(
        'Nenhuma participação encontrada com esse Nome completo, WhatsApp e Código de acesso.'
      );
    }
    const lookup = snap.data() as ParticipantLookup;

    const allCodes = Array.from(new Set(lookup.reservations.flatMap((r) => r.numbers)));
    const liveNumbersMap = new Map<string, RaffleNumber>();
    await Promise.all(
      allCodes.map(async (code) => {
        const nSnap = await getDocFromServer(doc(db, 'raffleNumbers', code));
        if (nSnap.exists()) {
          liveNumbersMap.set(code, nSnap.data() as RaffleNumber);
        }
      })
    );

    const syncedReservations: LookupReservationEntry[] = lookup.reservations.map((entry) => {
      const firstNum = liveNumbersMap.get(entry.numbers[0]);
      if (!firstNum) return entry;
      if (firstNum.reservationId === entry.reservationId) {
        if (
          firstNum.status === 'reserved' &&
          firstNum.reservedUntil &&
          firstNum.reservedUntil.toMillis() < serverTimeMs
        ) {
          return { ...entry, status: 'expired' };
        }
        if (firstNum.status === 'available') {
          return { ...entry, status: entry.status === 'cancelled' ? 'cancelled' : 'expired' };
        }
        return { ...entry, status: firstNum.status };
      }
      if (entry.status === 'reserved') {
        return { ...entry, status: 'expired' };
      }
      return entry;
    });

    return {
      lookup: { ...lookup, reservations: syncedReservations },
      accessCodeHash,
      serverTimeMs,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Nenhuma participação encontrada')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `participantLookups/${lookupHash}`);
  }
}

export async function confirmPaymentAtomic(
  reservation: Reservation,
  admin: { uid: string; email: string }
): Promise<void> {
  const nowIso = new Date(await fetchServerTimeMs().catch(() => Date.now())).toISOString();
  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.reservationId);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new Error('Reserva não encontrada.');
      }
      const resData = resSnap.data() as Reservation;
      if (resData.status !== 'reserved' && resData.status !== 'pending_review') {
        throw new Error(`Não é possível confirmar uma reserva com status "${resData.status}".`);
      }

      const numberRefs = resData.numbers.map((c) => doc(db, 'raffleNumbers', c));
      await Promise.all(numberRefs.map((r) => tx.get(r)));
      const lookupRef = doc(db, 'participantLookups', resData.lookupHash);
      const lookupSnap = await tx.get(lookupRef);

      tx.update(resRef, {
        status: 'paid',
        confirmedAt: serverTimestamp(),
        confirmedByUid: admin.uid,
        confirmedByEmail: admin.email,
        updatedAt: serverTimestamp(),
      });

      for (const numRef of numberRefs) {
        tx.update(numRef, {
          status: 'paid',
          updatedAt: serverTimestamp(),
        });
      }

      if (lookupSnap.exists()) {
        const lookupData = lookupSnap.data() as ParticipantLookup;
        const updatedEntries = lookupData.reservations.map((entry) =>
          entry.reservationId === resData.reservationId
            ? { ...entry, status: 'paid' as const, confirmedAtIso: nowIso }
            : entry
        );
        tx.update(lookupRef, {
          reservations: updatedEntries,
          updatedAt: serverTimestamp(),
        });
      }

      const logRef = doc(collection(db, 'auditLogs'));
      tx.set(logRef, {
        action: 'PAYMENT_CONFIRMED',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetId: resData.reservationId,
        details: `Pagamento confirmado para ${resData.fullName} — Números: ${resData.numbers.join(', ')} (R$ ${resData.totalAmount.toFixed(2)}).`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `reservations/${reservation.reservationId}`);
  }
}

export async function cancelReservationAtomic(
  reservation: Reservation,
  reason: string,
  admin: { uid: string; email: string }
): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const resRef = doc(db, 'reservations', reservation.reservationId);
      const resSnap = await tx.get(resRef);
      if (!resSnap.exists()) {
        throw new Error('Reserva não encontrada.');
      }
      const resData = resSnap.data() as Reservation;
      const numberRefs = resData.numbers.map((c) => doc(db, 'raffleNumbers', c));
      const numberSnaps = await Promise.all(numberRefs.map((r) => tx.get(r)));
      const lookupRef = doc(db, 'participantLookups', resData.lookupHash);
      const lookupSnap = await tx.get(lookupRef);

      tx.update(resRef, {
        status: 'cancelled',
        cancelledAt: serverTimestamp(),
        cancelledByUid: admin.uid,
        cancelReason: reason.trim() || 'Cancelado pela administração',
        updatedAt: serverTimestamp(),
      });

      for (let i = 0; i < numberSnaps.length; i++) {
        const snap = numberSnaps[i];
        if (snap.exists() && snap.data().reservationId === resData.reservationId) {
          tx.update(numberRefs[i], {
            status: 'available',
            reservationId: null,
            reservedAt: null,
            reservedUntil: null,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (lookupSnap.exists()) {
        const lookupData = lookupSnap.data() as ParticipantLookup;
        const updatedEntries = lookupData.reservations.map((entry) =>
          entry.reservationId === resData.reservationId
            ? { ...entry, status: 'cancelled' as const }
            : entry
        );
        tx.update(lookupRef, {
          reservations: updatedEntries,
          updatedAt: serverTimestamp(),
        });
      }

      const logRef = doc(collection(db, 'auditLogs'));
      tx.set(logRef, {
        action: 'RESERVATION_CANCELLED',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetId: resData.reservationId,
        details: `Reserva cancelada (${resData.numbers.join(', ')}) — Motivo: ${reason.trim() || 'Não informado'}.`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `reservations/${reservation.reservationId}`);
  }
}

export async function releaseExpiredReservations(
  numbers: RaffleNumber[],
  serverNowMs: number,
  admin?: { uid: string; email: string } | null
): Promise<number> {
  const expired = numbers.filter(
    (n) => n.status === 'reserved' && n.reservedUntil != null && n.reservedUntil.toMillis() <= serverNowMs
  );
  if (expired.length === 0) return 0;

  let releasedCount = 0;
  try {
    const batch = writeBatch(db);
    const affectedReservationIds = new Set<string>();

    for (const num of expired) {
      if (num.reservationId) affectedReservationIds.add(num.reservationId);
      batch.update(doc(db, 'raffleNumbers', num.code), {
        status: 'available',
        reservationId: null,
        reservedAt: null,
        reservedUntil: null,
        updatedAt: serverTimestamp(),
      });
      releasedCount++;
    }

    if (admin) {
      for (const resId of affectedReservationIds) {
        batch.update(doc(db, 'reservations', resId), {
          status: 'expired',
          updatedAt: serverTimestamp(),
        });
      }
      const logRef = doc(collection(db, 'auditLogs'));
      batch.set(logRef, {
        action: 'EXPIRED_RELEASED',
        actorUid: admin.uid,
        actorEmail: admin.email,
        targetId: 'raffleNumbers',
        details: `${releasedCount} número(s) com reserva expirada (>48h sem pagamento informado) liberados automaticamente.`,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    console.warn('Liberação automática concorrente:', error);
  }
  return releasedCount;
}

export type PendingCampaignImageMap = Partial<
  Record<CampaignImageId, Omit<CampaignImageDoc, 'updatedAt' | 'updatedByEmail'> | null>
>;

export async function updateCampaignConfig(
  config: CampaignConfig,
  admin: { uid: string; email: string },
  pendingImages?: PendingCampaignImageMap
): Promise<CampaignConfig> {
  try {
    const campaignRef = doc(db, 'campaigns', 'main');
    const existingSnap = await getDocFromServer(campaignRef).catch(() => null);
    const serverNumbersInitialized = Boolean(
      existingSnap?.exists() ? existingSnap.data()?.numbersInitialized : config.numbersInitialized
    );

    const cleanConfig = sanitizeCampaignPayload(
      config,
      serverNumbersInitialized || Boolean(config.numbersInitialized)
    );

    const batch = writeBatch(db);
    batch.set(campaignRef, {
      ...cleanConfig,
      updatedAt: serverTimestamp(),
      updatedByEmail: admin.email,
    });

    if (pendingImages) {
      const entries = Object.entries(pendingImages) as Array<
        [CampaignImageId, Omit<CampaignImageDoc, 'updatedAt' | 'updatedByEmail'> | null | undefined]
      >;
      for (const [imageId, imgPayload] of entries) {
        const imgRef = doc(db, 'campaignImages', imageId);
        if (imgPayload === null) {
          batch.delete(imgRef);
        } else if (imgPayload) {
          batch.set(imgRef, {
            imageId,
            dataUrl: imgPayload.dataUrl,
            mimeType: imgPayload.mimeType,
            width: Math.round(imgPayload.width),
            height: Math.round(imgPayload.height),
            byteSize: Math.round(imgPayload.byteSize),
            updatedAt: serverTimestamp(),
            updatedByEmail: admin.email,
          });
        }
      }
    }

    const logRef = doc(collection(db, 'auditLogs'));
    batch.set(logRef, {
      action: 'CAMPAIGN_UPDATED',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: 'campaigns/main',
      details: `Configurações atualizadas (Chave Pix: ${cleanConfig.pixKeyType || 'email'}, Valor: R$ ${cleanConfig.ticketPrice.toFixed(2)}, Modo: ${cleanConfig.demoMode ? 'Demonstração' : 'Oficial'}).`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return cleanConfig;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, 'campaigns/main');
  }
}

export async function authorizeAdminEmail(
  targetEmail: string,
  name: string,
  admin: { uid: string; email: string }
): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase();
  const cleanName = name.trim();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanEmail)) {
    throw new Error('Informe um e-mail Google válido.');
  }
  if (cleanName.length < 2) {
    throw new Error('Informe o nome do administrador autorizado.');
  }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'adminEmails', cleanEmail), {
      email: cleanEmail,
      name: cleanName,
      role: 'admin',
      addedByEmail: admin.email,
      createdAt: serverTimestamp(),
    });
    const logRef = doc(collection(db, 'auditLogs'));
    batch.set(logRef, {
      action: 'ADMIN_AUTHORIZED',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: cleanEmail,
      details: `Administrador autorizado individualmente: ${cleanName} (${cleanEmail}).`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `adminEmails/${cleanEmail}`);
  }
}

export async function revokeAdminEmail(
  targetEmail: string,
  admin: { uid: string; email: string }
): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase();
  if (cleanEmail === 'but.metabolismo.ufs@gmail.com') {
    throw new Error('Não é possível remover o administrador principal da campanha.');
  }
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'adminEmails', cleanEmail));
    const logRef = doc(collection(db, 'auditLogs'));
    batch.set(logRef, {
      action: 'ADMIN_REVOKED',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: cleanEmail,
      details: `Acesso administrativo revogado para ${cleanEmail}.`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `adminEmails/${cleanEmail}`);
  }
}

export async function fetchReservationById(reservationId: string): Promise<Reservation | null> {
  if (!reservationId) return null;
  const snap = await getDocFromServer(doc(db, 'reservations', reservationId));
  return snap.exists() ? (snap.data() as Reservation) : null;
}

export async function fetchEligiblePaidNumbersFromFirestore(): Promise<EligibleNumbersReport> {
  try {
    const [paidNumbersSnap, paidReservationsSnap] = await Promise.all([
      getDocsFromServer(
        query(collection(db, 'raffleNumbers'), where('status', '==', 'paid'), limit(200))
      ),
      getDocsFromServer(
        query(collection(db, 'reservations'), where('status', '==', 'paid'), limit(200))
      ),
    ]);

    const paidNumbers = paidNumbersSnap.docs.map((d) => d.data() as RaffleNumber);
    const paidReservations = paidReservationsSnap.docs.map((d) => d.data() as Reservation);
    return extractVerifiedPaidCodes(paidNumbers, paidReservations, 200);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'raffleNumbers/paid');
  }
}

async function computeShortSha256(text: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle !== 'undefined') {
    const encoded = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 12);
  }
  return `len${text.length}`;
}

export async function consolidateEligibleNumbersList(admin: {
  uid: string;
  email: string;
}): Promise<{ report: EligibleNumbersReport; consolidatedAt: Date; checksum: string }> {
  try {
    const campaignSnap = await getDocFromServer(doc(db, 'campaigns', 'main'));
    if (!campaignSnap.exists() || !campaignSnap.data()?.campaignClosed) {
      throw new Error(
        'Para consolidar a lista definitiva, encerre primeiro as participações da campanha na aba Configurações.'
      );
    }

    const report = await fetchEligiblePaidNumbersFromFirestore();
    const commaList = formatPaidNumbersCommaList(report.paidCodes);
    const checksum = await computeShortSha256(commaList);

    const logRef = await addDoc(collection(db, 'auditLogs'), {
      action: 'ELIGIBLE_LIST_CONSOLIDATED',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: 'campaigns/main',
      details: `Lista definitiva de números elegíveis consolidada após encerramento da campanha: ${report.totalPaid} pago(s), ${report.totalUnpaid} não pago(s) · Código de integridade: ${checksum}.`,
      createdAt: serverTimestamp(),
    });

    const savedSnap = await getDocFromServer(logRef).catch(() => null);
    const savedAt = savedSnap?.exists() && savedSnap.data()?.createdAt
      ? (savedSnap.data().createdAt as Timestamp).toDate()
      : new Date();

    return {
      report,
      consolidatedAt: savedAt,
      checksum,
    };
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'auditLogs');
  }
}

export async function publishDrawResults(
  draw: Omit<DrawResult, 'drawnAt' | 'drawnByUid' | 'drawnByEmail'>,
  admin: { uid: string; email: string }
): Promise<void> {
  try {
    const numberSnaps = await Promise.all(
      draw.winners.map((w) => getDocFromServer(doc(db, 'raffleNumbers', w.winningNumber)))
    );
    const numberDocs = numberSnaps.map((s) => (s.exists() ? (s.data() as RaffleNumber) : null));

    const reservationDocs = await Promise.all(
      numberDocs.map(async (numDoc) => {
        if (!numDoc?.reservationId) return null;
        const rSnap = await getDocFromServer(doc(db, 'reservations', numDoc.reservationId));
        return rSnap.exists() ? (rSnap.data() as Reservation) : null;
      })
    );

    const verifiedWinners = validateAndBuildDrawWinners(
      draw.winners.map((w, idx) => ({
        rank: w.rank,
        rawCode: w.winningNumber,
        prizeTitle: w.prizeTitle,
        numberDoc: numberDocs[idx],
        reservationDoc: reservationDocs[idx],
      }))
    );

    const winnersLogSummary = verifiedWinners
      .map((w) => `${w.rank}º=${w.winningNumber}`)
      .join(', ');

    const batch = writeBatch(db);
    batch.set(doc(db, 'drawResults', 'main'), {
      ...draw,
      winners: verifiedWinners,
      drawnAt: serverTimestamp(),
      drawnByUid: admin.uid,
      drawnByEmail: admin.email,
    });
    const logRef = doc(collection(db, 'auditLogs'));
    batch.set(logRef, {
      action: draw.rectificationNote ? 'DRAW_RECTIFIED' : 'DRAW_PUBLISHED',
      actorUid: admin.uid,
      actorEmail: admin.email,
      targetId: 'drawResults/main',
      details: `Apuração registrada (${draw.method}): ${winnersLogSummary}.`.slice(0, 600),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'drawResults/main');
  }
}
