import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Award,
  Ban,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  History,
  ImageOff,
  Instagram,
  Lock,
  LogOut,
  Maximize2,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Tv,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { DEFAULT_CAMPAIGN_CONFIG } from '../lib/defaultCampaign';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  extractFriendlyFirestoreError,
  formatBRL,
  formatCountdown,
  formatDateTimeBR,
  maskDisplayNameForLive,
} from '../lib/formatters';
import {
  getNumberStatusLabel,
  normalizeDrawCode,
  validateAndBuildDrawWinners,
} from '../lib/drawValidation';
import {
  buildEligiblePaidNumbersCsv,
  formatPaidNumbersCommaList,
  type EligibleNumbersReport,
} from '../lib/eligibleNumbers';
import { compressImageForFirestore } from '../lib/imageUtils';
import {
  authorizeAdminEmail,
  cancelReservationAtomic,
  confirmPaymentAtomic,
  consolidateEligibleNumbersList,
  fetchEligiblePaidNumbersFromFirestore,
  fetchReservationById,
  initializeCampaignInCloud,
  publishDrawResults,
  releaseExpiredReservations,
  resetDemoNumbersInCloud,
  revokeAdminEmail,
  startNewRaffleInCloud,
  updateCampaignConfig,
  type PendingCampaignImageMap,
} from '../services/raffleService';
import type {
  AdminEmail,
  AuditLog,
  CampaignConfig,
  CampaignImageDoc,
  CampaignImageId,
  DrawResult,
  PixKeyType,
  RaffleNumber,
  Reservation,
  ReservationStatus,
} from '../types/raffle';
import { PixQrCard } from './PixQrCard';
import { PrizeImageModal } from './PrizeImageModal';

interface AdminPanelProps {
  user: User | null;
  campaign: CampaignConfig;
  cloudImages: Partial<Record<CampaignImageId, CampaignImageDoc>>;
  numbers: RaffleNumber[];
  drawResult: DrawResult | null;
  isConnected: boolean;
  serverOffsetMs: number;
  initialAuthError?: string;
  onOpenLiveScreen: () => void;
  onBackToPublic: () => void;
}

type AdminTab = 'overview' | 'reservations' | 'settings' | 'admins' | 'draw' | 'audit';

export function AdminPanel({
  user,
  campaign,
  cloudImages,
  numbers,
  drawResult,
  isConnected,
  serverOffsetMs,
  initialAuthError = '',
  onOpenLiveScreen,
  onBackToPublic,
}: AdminPanelProps) {
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState(initialAuthError);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState<boolean | null>(null);

  useEffect(() => {
    if (initialAuthError) {
      setAuthError(initialAuthError);
    }
  }, [initialAuthError]);

  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [adminEmails, setAdminEmails] = useState<AdminEmail[]>([]);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [actionBanner, setActionBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const [resFilter, setResFilter] = useState<'all' | ReservationStatus>('all');
  const [resSearch, setResSearch] = useState('');
  const [inspectNumberCode, setInspectNumberCode] = useState<string | null>(null);

  const [draftConfig, setDraftConfig] = useState<CampaignConfig>(campaign);
  const [ticketPriceInput, setTicketPriceInput] = useState<string>(String(campaign.ticketPrice));
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingImages, setPendingImages] = useState<PendingCampaignImageMap>({});
  const [imageUploadBusy, setImageUploadBusy] = useState<CampaignImageId | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [expandedPrizePreview, setExpandedPrizePreview] = useState<{
    rank: number;
    title: string;
    description: string;
    imageUrl: string;
  } | null>(null);

  // Add individual admin form
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);

  // Draw form state
  const [drawMethod, setDrawMethod] = useState(
    drawResult?.method || campaign.drawMethodText || 'Loteria Federal (3 últimos algarismos)'
  );
  const [drawMethodRef, setDrawMethodRef] = useState(drawResult?.methodReference || '');
  const [win1, setWin1] = useState(drawResult?.winners?.[0]?.winningNumber || '');
  const [win2, setWin2] = useState(drawResult?.winners?.[1]?.winningNumber || '');
  const [win3, setWin3] = useState(drawResult?.winners?.[2]?.winningNumber || '');
  const [win4, setWin4] = useState(drawResult?.winners?.[3]?.winningNumber || '');
  const [rectificationNote, setRectificationNote] = useState('');
  const [publishingDraw, setPublishingDraw] = useState(false);
  const [drawFeedback, setDrawFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [extraPaidReservations, setExtraPaidReservations] = useState<Record<string, Reservation>>({});
  const [eligibleReport, setEligibleReport] = useState<EligibleNumbersReport | null>(null);
  const [loadingEligible, setLoadingEligible] = useState(false);
  const [eligibleError, setEligibleError] = useState('');
  const [copiedPaidList, setCopiedPaidList] = useState(false);
  const [consolidatingList, setConsolidatingList] = useState(false);
  const [consolidationFeedback, setConsolidationFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // New raffle cycle panel state
  const [newRafflePanelOpen, setNewRafflePanelOpen] = useState(false);
  const [auditOkChecked, setAuditOkChecked] = useState(false);
  const [nextRaffleTitle, setNextRaffleTitle] = useState('');
  const [nextRafflePurpose, setNextRafflePurpose] = useState('');
  const [startingNewRaffle, setStartingNewRaffle] = useState(false);
  const [newRaffleError, setNewRaffleError] = useState('');
  const [showArchivedAudit, setShowArchivedAudit] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now() + serverOffsetMs), 1000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      setDraftConfig(campaign);
      setTicketPriceInput(String(campaign.ticketPrice));
    } else if (campaign.numbersInitialized && !draftConfig.numbersInitialized) {
      setDraftConfig((prev) => ({ ...prev, numbersInitialized: true }));
    }
  }, [campaign, hasUnsavedChanges, draftConfig.numbersInitialized]);

  useEffect(() => {
    if (drawResult) {
      setDrawMethod(drawResult.method);
      setDrawMethodRef(drawResult.methodReference || '');
      setWin1(drawResult.winners[0]?.winningNumber || '');
      setWin2(drawResult.winners[1]?.winningNumber || '');
      setWin3(drawResult.winners[2]?.winningNumber || '');
      setWin4(drawResult.winners[3]?.winningNumber || '');
    } else {
      setDrawMethod(campaign.drawMethodText || 'Loteria Federal (3 últimos algarismos)');
      setDrawMethodRef('');
      setWin1('');
      setWin2('');
      setWin3('');
      setWin4('');
      setRectificationNote('');
    }
  }, [drawResult, campaign.drawMethodText]);

  // Verify Google user is an authorized admin (bootstrap OR admins/{uid} OR adminEmails/{email})
  useEffect(() => {
    let active = true;
    async function verifyAdmin() {
      if (!user) {
        if (active) setIsAuthorizedAdmin(null);
        return;
      }
      if (user.email?.toLowerCase() === 'but.metabolismo.ufs@gmail.com' && user.emailVerified) {
        if (active) setIsAuthorizedAdmin(true);
        return;
      }
      try {
        const uidSnap = await getDoc(doc(db, 'admins', user.uid));
        if (uidSnap.exists()) {
          if (active) setIsAuthorizedAdmin(true);
          return;
        }
        if (user.email && user.emailVerified) {
          const emailSnap = await getDoc(doc(db, 'adminEmails', user.email.toLowerCase()));
          if (active) setIsAuthorizedAdmin(emailSnap.exists());
          return;
        }
        if (active) setIsAuthorizedAdmin(false);
      } catch {
        if (active) setIsAuthorizedAdmin(false);
      }
    }
    verifyAdmin();
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (!user || !isAuthorizedAdmin) {
      setReservations([]);
      setAuditLogs([]);
      setAdminEmails([]);
      return;
    }

    const resQuery = query(
      collection(db, 'reservations'),
      orderBy('reservedAt', 'desc'),
      limit(200)
    );
    const unsubRes = onSnapshot(
      resQuery,
      (snap) => {
        setReservations(snap.docs.map((d) => d.data() as Reservation));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'reservations');
      }
    );

    const logQuery = query(
      collection(db, 'auditLogs'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubLogs = onSnapshot(
      logQuery,
      (snap) => {
        const docs = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
          .sort(
            (a, b) =>
              (b.createdAt ? b.createdAt.toMillis() : Number.MAX_SAFE_INTEGER) -
              (a.createdAt ? a.createdAt.toMillis() : Number.MAX_SAFE_INTEGER)
          );
        setAuditLogs(docs);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'auditLogs');
      }
    );

    const adminsQuery = query(collection(db, 'adminEmails'), limit(50));
    const unsubAdmins = onSnapshot(
      adminsQuery,
      (snap) => {
        setAdminEmails(snap.docs.map((d) => d.data() as AdminEmail));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'adminEmails');
      }
    );

    return () => {
      unsubRes();
      unsubLogs();
      unsubAdmins();
    };
  }, [user, isAuthorizedAdmin]);

  const formatAuthError = (err: unknown): string => {
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : '';
    const host = typeof window !== 'undefined' ? window.location.hostname : '';

    if (code === 'auth/unauthorized-domain') {
      return `O domínio "${host}" ainda não está autorizado no Firebase Authentication. Acesse o Console do Firebase (projeto vernal-catfish-479910-d9) → Authentication → Configurações → Domínios autorizados e adicione: ${host}`;
    }
    if (code === 'auth/popup-blocked') {
      return 'O navegador bloqueou a janela pop-up do Google. Permita pop-ups para este site ou use o botão "Entrar via redirecionamento".';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'A janela de login com Google foi fechada antes da conclusão. Tente novamente.';
    }
    if (code === 'auth/operation-not-supported-in-this-environment') {
      return 'Este ambiente não suporta pop-up de login. Use "Entrar via redirecionamento".';
    }
    if (code === 'auth/network-request-failed') {
      return 'Falha de conexão ao autenticar com o Google. Verifique sua internet e tente novamente.';
    }
    return code
      ? `Não foi possível concluir o login com Google (${code}).`
      : 'Não foi possível concluir o login com Google.';
  };

  const handleGoogleLogin = async () => {
    setAuthError('');
    setAuthLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === 'string'
          ? (err as { code: string }).code
          : '';
      if (
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') &&
        typeof window !== 'undefined' &&
        window.self === window.top
      ) {
        try {
          window.location.hash = 'admin';
          await signInWithRedirect(auth, new GoogleAuthProvider());
          return;
        } catch (redirectErr) {
          setAuthError(formatAuthError(redirectErr));
        }
      } else {
        setAuthError(formatAuthError(err));
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleRedirectLogin = async () => {
    setAuthError('');
    setAuthLoading(true);
    try {
      if (typeof window !== 'undefined') {
        window.location.hash = 'admin';
      }
      await signInWithRedirect(auth, new GoogleAuthProvider());
    } catch (err) {
      setAuthError(formatAuthError(err));
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const kpis = useMemo(() => {
    let available = 0;
    let reserved = 0;
    let pendingReview = 0;
    let paid = 0;
    let expiredCount = 0;

    for (const n of numbers) {
      if (n.status === 'available') available++;
      else if (n.status === 'paid') paid++;
      else if (n.status === 'pending_review') pendingReview++;
      else if (n.status === 'reserved') {
        if (n.reservedUntil && n.reservedUntil.toMillis() <= nowMs) {
          expiredCount++;
        } else {
          reserved++;
        }
      }
    }

    const totalConfirmedRevenue = reservations
      .filter((r) => r.status === 'paid')
      .reduce((acc, r) => acc + r.totalAmount, 0);

    const totalPendingRevenue = reservations
      .filter((r) => r.status === 'pending_review' || r.status === 'reserved')
      .reduce((acc, r) => acc + r.totalAmount, 0);

    return {
      available,
      reserved,
      pendingReview,
      paid,
      expiredCount,
      totalConfirmedRevenue,
      totalPendingRevenue,
    };
  }, [numbers, reservations, nowMs]);

  const filteredReservations = useMemo(() => {
    const q = resSearch.trim().toLowerCase();
    return reservations.filter((r) => {
      if (resFilter !== 'all' && r.status !== resFilter) return false;
      if (!q) return true;
      return (
        r.fullName.toLowerCase().includes(q) ||
        r.whatsappDisplay.includes(q) ||
        r.whatsappNormalized.includes(q) ||
        r.numbers.some((num) => num.includes(q))
      );
    });
  }, [reservations, resFilter, resSearch]);

  const inspectedReservation = useMemo(() => {
    if (!inspectNumberCode) return null;
    const numObj = numbers.find((n) => n.code === inspectNumberCode);
    if (!numObj?.reservationId) return null;
    return reservations.find((r) => r.reservationId === numObj.reservationId) || null;
  }, [inspectNumberCode, numbers, reservations]);

  const runAction = async (id: string, fn: () => Promise<void>, successMessage: string) => {
    if (!isConnected) {
      setActionBanner({
        type: 'err',
        text: 'Conexão perdida com o Firebase. Operação bloqueada até a reconexão.',
      });
      return;
    }
    setActionBanner(null);
    setBusyActionId(id);
    try {
      await fn();
      setActionBanner({ type: 'ok', text: successMessage });
    } catch (err) {
      setActionBanner({ type: 'err', text: extractFriendlyFirestoreError(err) });
    } finally {
      setBusyActionId(null);
    }
  };

  const updateDraft = (updater: (prev: CampaignConfig) => CampaignConfig) => {
    setHasUnsavedChanges(true);
    setSettingsFeedback(null);
    setDraftConfig((prev) => updater(prev));
  };

  const resolvePreviewImage = (rawUrl: string | undefined, imageId: CampaignImageId): string => {
    const pending = pendingImages[imageId];
    if (pending) return pending.dataUrl;
    if (pending === null && !rawUrl) return '';
    if (rawUrl?.startsWith('cloud:')) {
      return cloudImages[imageId]?.dataUrl || '';
    }
    return rawUrl || '';
  };

  const handleLocalImageSelect = async (imageId: CampaignImageId, file: File | null) => {
    if (!file) return;
    setImageUploadBusy(imageId);
    setSettingsFeedback(null);
    try {
      const compressed = await compressImageForFirestore(file, imageId);
      setPendingImages((prev) => ({ ...prev, [imageId]: compressed }));
      const cloudRef = `cloud:${imageId}`;
      updateDraft((prev) => {
        if (imageId === 'logo') {
          return { ...prev, logoUrl: cloudRef };
        }
        const prizeIdx =
          imageId === 'prize_1' ? 0 : imageId === 'prize_2' ? 1 : imageId === 'prize_3' ? 2 : 3;
        const nextPrizes = [
          prev.prizes[0] || DEFAULT_CAMPAIGN_CONFIG.prizes[0],
          prev.prizes[1] || DEFAULT_CAMPAIGN_CONFIG.prizes[1],
          prev.prizes[2] || DEFAULT_CAMPAIGN_CONFIG.prizes[2],
          prev.prizes[3] || DEFAULT_CAMPAIGN_CONFIG.prizes[3],
        ] as CampaignConfig['prizes'];
        nextPrizes[prizeIdx] = { ...nextPrizes[prizeIdx], imageUrl: cloudRef };
        return { ...prev, prizes: nextPrizes };
      });
      const kb = Math.max(1, Math.round(compressed.byteSize / 1024));
      setSettingsFeedback({
        type: 'ok',
        text: `Imagem preparada e comprimida (${kb} KB · ${compressed.width}×${compressed.height}px). Clique em "Salvar alterações" para gravar no Firestore.`,
      });
    } catch (err) {
      setSettingsFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao processar a imagem selecionada.',
      });
    } finally {
      setImageUploadBusy(null);
    }
  };

  const handleClearOrExternalImage = (imageId: CampaignImageId, nextUrl: string) => {
    setPendingImages((prev) => ({
      ...prev,
      [imageId]: cloudImages[imageId] ? null : undefined,
    }));
    updateDraft((prev) => {
      if (imageId === 'logo') {
        return { ...prev, logoUrl: nextUrl };
      }
      const prizeIdx =
        imageId === 'prize_1' ? 0 : imageId === 'prize_2' ? 1 : imageId === 'prize_3' ? 2 : 3;
      const nextPrizes = [
        prev.prizes[0] || DEFAULT_CAMPAIGN_CONFIG.prizes[0],
        prev.prizes[1] || DEFAULT_CAMPAIGN_CONFIG.prizes[1],
        prev.prizes[2] || DEFAULT_CAMPAIGN_CONFIG.prizes[2],
        prev.prizes[3] || DEFAULT_CAMPAIGN_CONFIG.prizes[3],
      ] as CampaignConfig['prizes'];
      nextPrizes[prizeIdx] = { ...nextPrizes[prizeIdx], imageUrl: nextUrl };
      return { ...prev, prizes: nextPrizes };
    });
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!user?.email) {
      setSettingsFeedback({
        type: 'err',
        text: 'Sessão administrativa não identificada. Faça login novamente com sua conta Google.',
      });
      return;
    }

    const parsedPrice = Number(ticketPriceInput.replace(',', '.'));
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 10000) {
      setSettingsFeedback({
        type: 'err',
        text: 'Informe um valor individual válido para cada número (ex.: 20 ou 25.50).',
      });
      return;
    }

    const candidateConfig: CampaignConfig = {
      ...draftConfig,
      ticketPrice: Number(parsedPrice.toFixed(2)),
    };

    if (!candidateConfig.demoMode) {
      const legal = candidateConfig.legalCompliance;
      if (
        !legal?.regulationsApproved ||
        !legal?.bankAccountValidated ||
        !legal?.legalAuthorizationConfirmed ||
        !legal?.authorizationReference.trim()
      ) {
        const msg =
          'Para ativar a campanha oficial, confirme todos os itens de regularização legal e informe a referência da autorização.';
        setSettingsFeedback({ type: 'err', text: msg });
        setActionBanner({ type: 'err', text: msg });
        return;
      }
    }

    setSavingSettings(true);
    setSettingsFeedback(null);
    setActionBanner(null);
    try {
      const saved = await updateCampaignConfig(
        candidateConfig,
        { uid: user.uid, email: user.email },
        pendingImages
      );
      setDraftConfig(saved);
      setTicketPriceInput(String(saved.ticketPrice));
      setPendingImages({});
      setHasUnsavedChanges(false);
      const okMsg =
        'Alterações salvas com sucesso no Firestore! A página pública e todos os dispositivos conectados foram atualizados.';
      setSettingsFeedback({ type: 'ok', text: okMsg });
      setActionBanner({ type: 'ok', text: okMsg });
    } catch (err) {
      const errMsg = `Não foi possível salvar as configurações: ${extractFriendlyFirestoreError(err)}`;
      setSettingsFeedback({ type: 'err', text: errMsg });
      setActionBanner({ type: 'err', text: errMsg });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;
    setSavingAdmin(true);
    setActionBanner(null);
    try {
      await authorizeAdminEmail(newAdminEmail, newAdminName, {
        uid: user.uid,
        email: user.email,
      });
      setNewAdminEmail('');
      setNewAdminName('');
      setActionBanner({ type: 'ok', text: 'Administrador autorizado com sucesso.' });
    } catch (err) {
      setActionBanner({ type: 'err', text: extractFriendlyFirestoreError(err) });
    } finally {
      setSavingAdmin(false);
    }
  };

  // Ensure any paid reservation referenced by draw numbers is loaded even if outside top-200 recent list
  useEffect(() => {
    if (!user || !isAuthorizedAdmin) return;
    const candidateRawCodes = [
      win1,
      win2,
      win3,
      win4,
      ...(drawResult?.winners?.map((w) => w.winningNumber) ?? []),
    ];
    const neededResIds = new Set<string>();
    for (const raw of candidateRawCodes) {
      const clean = normalizeDrawCode(raw);
      if (!clean) continue;
      const numDoc = numbers.find((n) => n.code === clean);
      if (numDoc?.reservationId) {
        const alreadyHave =
          reservations.some((r) => r.reservationId === numDoc.reservationId) ||
          Boolean(extraPaidReservations[numDoc.reservationId]);
        if (!alreadyHave) {
          neededResIds.add(numDoc.reservationId);
        }
      }
    }
    if (neededResIds.size === 0) return;

    let active = true;
    Promise.all(
      Array.from(neededResIds).map(async (resId) => {
        try {
          return await fetchReservationById(resId);
        } catch {
          return null;
        }
      })
    ).then((loaded) => {
      if (!active) return;
      const updates: Record<string, Reservation> = {};
      for (const res of loaded) {
        if (res) updates[res.reservationId] = res;
      }
      if (Object.keys(updates).length > 0) {
        setExtraPaidReservations((prev) => ({ ...prev, ...updates }));
      }
    });
    return () => {
      active = false;
    };
  }, [user, isAuthorizedAdmin, win1, win2, win3, win4, drawResult, numbers, reservations, extraPaidReservations]);

  const resolveWinnerForNumber = (rawCode: string) => {
    const clean = normalizeDrawCode(rawCode);
    if (!clean) {
      return {
        validCode: false,
        code: '',
        numDoc: null as RaffleNumber | null,
        matchedRes: null as Reservation | null,
        isPaid: false,
        statusLabel: 'Informe um número entre 001 e 200',
        displayName: '',
      };
    }

    const numDoc = numbers.find((n) => n.code === clean) ?? null;
    const matchedRes =
      (numDoc?.reservationId
        ? reservations.find((r) => r.reservationId === numDoc.reservationId) ??
          extraPaidReservations[numDoc.reservationId]
        : undefined) ??
      reservations.find((r) => r.status === 'paid' && r.numbers.includes(clean)) ??
      null;

    const isPaid = Boolean(
      numDoc?.status === 'paid' && matchedRes && matchedRes.status === 'paid'
    );

    return {
      validCode: true,
      code: clean,
      numDoc,
      matchedRes,
      isPaid,
      statusLabel: getNumberStatusLabel(numDoc?.status),
      displayName: isPaid && matchedRes ? maskDisplayNameForLive(matchedRes.fullName) : '',
    };
  };

  const { currentCycleAuditLogs, archivedAuditLogs } = useMemo(() => {
    const resetIdx = auditLogs.findIndex(
      (l) => l.action === 'NEW_RAFFLE_STARTED' || l.action === 'DEMO_RESET'
    );
    if (resetIdx === -1) {
      return { currentCycleAuditLogs: auditLogs, archivedAuditLogs: [] as AuditLog[] };
    }
    return {
      currentCycleAuditLogs: auditLogs.slice(0, resetIdx),
      archivedAuditLogs: auditLogs.slice(resetIdx),
    };
  }, [auditLogs]);

  const latestConsolidationLog = useMemo(
    () => currentCycleAuditLogs.find((l) => l.action === 'ELIGIBLE_LIST_CONSOLIDATED') || null,
    [currentCycleAuditLogs]
  );

  const clearLocalCycleUiState = () => {
    setInspectNumberCode(null);
    setResSearch('');
    setResFilter('all');
    setExtraPaidReservations({});
    setEligibleReport(null);
    setConsolidationFeedback(null);
    setDrawFeedback(null);
    setWin1('');
    setWin2('');
    setWin3('');
    setWin4('');
    setDrawMethodRef('');
    setRectificationNote('');
    setShowArchivedAudit(false);
  };

  const handleOpenNewRafflePanel = () => {
    setNewRaffleError('');
    setAuditOkChecked(false);
    setNextRaffleTitle(campaign.title);
    setNextRafflePurpose(campaign.purpose || '');
    setNewRafflePanelOpen(true);
  };

  const handleStartNewRaffle = async () => {
    if (!user?.email) return;
    setNewRaffleError('');
    setActionBanner(null);

    if (!drawResult?.published || drawResult.winners.length < 3) {
      setNewRaffleError(
        'Registre primeiro os números sorteados na aba Apuração e Resultados antes de iniciar uma nova rifa.'
      );
      return;
    }
    if (!auditOkChecked) {
      setNewRaffleError(
        'Marque a caixa de confirmação dando OK na auditoria antes de prosseguir.'
      );
      return;
    }

    setStartingNewRaffle(true);
    try {
      const result = await startNewRaffleInCloud({
        admin: { uid: user.uid, email: user.email },
        auditConfirmed: auditOkChecked,
        nextTitle: nextRaffleTitle,
        nextPurpose: nextRafflePurpose,
      });
      clearLocalCycleUiState();
      setNewRafflePanelOpen(false);
      setAuditOkChecked(false);
      setActionBanner({
        type: 'ok',
        text: `Nova rifa iniciada com sucesso! Grade de 200 números disponível, lista de compradores (${result.deletedReservations} registro(s)), valores, apuração anterior (${result.previousWinnersSummary}) e auditoria da campanha atual zerados.`,
      });
    } catch (err) {
      setNewRaffleError(extractFriendlyFirestoreError(err));
    } finally {
      setStartingNewRaffle(false);
    }
  };

  const loadEligibleNumbers = async () => {
    if (!user || !isAuthorizedAdmin) return;
    setLoadingEligible(true);
    setEligibleError('');
    try {
      const report = await fetchEligiblePaidNumbersFromFirestore();
      setEligibleReport(report);
    } catch (err) {
      setEligibleError(extractFriendlyFirestoreError(err));
    } finally {
      setLoadingEligible(false);
    }
  };

  useEffect(() => {
    if (tab !== 'draw' || !user || !isAuthorizedAdmin || !isConnected) return;
    let active = true;
    setLoadingEligible(true);
    setEligibleError('');
    fetchEligiblePaidNumbersFromFirestore()
      .then((report) => {
        if (active) setEligibleReport(report);
      })
      .catch((err) => {
        if (active) setEligibleError(extractFriendlyFirestoreError(err));
      })
      .finally(() => {
        if (active) setLoadingEligible(false);
      });
    return () => {
      active = false;
    };
  }, [tab, user, isAuthorizedAdmin, isConnected]);

  const handleCopyPaidNumbers = async () => {
    if (!eligibleReport || eligibleReport.paidCodes.length === 0) return;
    const formatted = formatPaidNumbersCommaList(eligibleReport.paidCodes);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(formatted);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = formatted;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedPaidList(true);
      setTimeout(() => setCopiedPaidList(false), 2500);
    } catch {
      setEligibleError('Não foi possível copiar automaticamente. Selecione a lista exibida abaixo.');
    }
  };

  const handleExportPaidCsv = () => {
    if (!eligibleReport || eligibleReport.paidCodes.length === 0) return;
    const csv = buildEligiblePaidNumbersCsv(eligibleReport.paidCodes);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `numeros-elegiveis-apuracao-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleConsolidateEligibleList = async () => {
    if (!user?.email) return;
    setConsolidationFeedback(null);
    setEligibleError('');
    setConsolidatingList(true);
    try {
      const result = await consolidateEligibleNumbersList({
        uid: user.uid,
        email: user.email,
      });
      setEligibleReport(result.report);
      setConsolidationFeedback({
        type: 'ok',
        text: `Lista definitiva consolidada em ${formatDateTimeBR(result.consolidatedAt)} (${result.report.totalPaid} número(s) pago(s) · Código: ${result.checksum}).`,
      });
    } catch (err) {
      setConsolidationFeedback({
        type: 'err',
        text: extractFriendlyFirestoreError(err),
      });
    } finally {
      setConsolidatingList(false);
    }
  };

  const handlePublishDraw = async (e: FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;
    setDrawFeedback(null);
    setActionBanner(null);

    if (drawMethod.trim().length < 3) {
      const msg = 'Informe o método de apuração previsto no regulamento.';
      setDrawFeedback({ type: 'err', text: msg });
      setActionBanner({ type: 'err', text: msg });
      return;
    }

    if (drawResult?.locked && rectificationNote.trim().length < 10) {
      const msg =
        'Os resultados já estão bloqueados. Para retificar, informe uma justificativa formal (mínimo 10 caracteres).';
      setDrawFeedback({ type: 'err', text: msg });
      setActionBanner({ type: 'err', text: msg });
      return;
    }

    const r1 = resolveWinnerForNumber(win1);
    const r2 = resolveWinnerForNumber(win2);
    const r3 = resolveWinnerForNumber(win3);
    const r4 = resolveWinnerForNumber(win4);

    let verifiedWinners;
    try {
      verifiedWinners = validateAndBuildDrawWinners([
        {
          rank: 1,
          rawCode: win1,
          prizeTitle: campaign.prizes[0].title || '1º Prêmio',
          numberDoc: r1.numDoc,
          reservationDoc: r1.matchedRes,
        },
        {
          rank: 2,
          rawCode: win2,
          prizeTitle: campaign.prizes[1].title || '2º Prêmio',
          numberDoc: r2.numDoc,
          reservationDoc: r2.matchedRes,
        },
        {
          rank: 3,
          rawCode: win3,
          prizeTitle: campaign.prizes[2].title || '3º Prêmio',
          numberDoc: r3.numDoc,
          reservationDoc: r3.matchedRes,
        },
        {
          rank: 4,
          rawCode: win4,
          prizeTitle: campaign.prizes[3]?.title || '4º Prêmio',
          numberDoc: r4.numDoc,
          reservationDoc: r4.matchedRes,
        },
      ]);
    } catch (validationErr) {
      const msg = extractFriendlyFirestoreError(validationErr);
      setDrawFeedback({ type: 'err', text: msg });
      setActionBanner({ type: 'err', text: msg });
      return;
    }

    setPublishingDraw(true);
    try {
      await publishDrawResults(
        {
          published: true,
          locked: true,
          method: drawMethod.trim(),
          methodReference: drawMethodRef.trim(),
          winners: verifiedWinners,
          ...(drawResult?.locked ? { rectificationNote: rectificationNote.trim() } : {}),
        },
        { uid: user.uid, email: user.email }
      );
      setRectificationNote('');
      const okMsg = 'Resultados da apuração registrados e publicados permanentemente no Firestore.';
      setDrawFeedback({ type: 'ok', text: okMsg });
      setActionBanner({ type: 'ok', text: okMsg });
    } catch (err) {
      const msg = extractFriendlyFirestoreError(err);
      setDrawFeedback({ type: 'err', text: msg });
      setActionBanner({ type: 'err', text: msg });
    } finally {
      setPublishingDraw(false);
    }
  };

  // --- Unauthenticated / Unauthorized Gate (Google Sign-In Only) ---
  if (!user || isAuthorizedAdmin === false) {
    return (
      <div className="max-w-md mx-auto px-4 py-12 sm:py-16">
        <div className="border border-slate-200 rounded-2xl p-6 sm:p-8 bg-white space-y-6">
          <div className="space-y-2">
            <div className="w-11 h-11 rounded-xl bg-[#D4AF37]/20 text-[#0C2326] flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="text-2xl font-display font-semibold text-[#0C2326]">
              Painel Administrativo
            </h1>
            <p className="text-sm text-[#4A6569]">
              Entre com uma conta Google autorizada pelos responsáveis do Ilê Ìṣọ̀kan.
            </p>
          </div>

          {user && isAuthorizedAdmin === false && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3.5 space-y-2">
              <p className="font-semibold">
                A conta {user.email} não está na lista de administradores autorizados.
              </p>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0C2326] font-semibold cursor-pointer"
              >
                Sair e entrar com outra conta Google
              </button>
            </div>
          )}

          {authError && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-3 leading-relaxed">
              {authError}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={authLoading}
              onClick={handleGoogleLogin}
              className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors cursor-pointer disabled:opacity-50"
            >
              {authLoading ? 'Autenticando...' : 'Entrar com Google (Administrador)'}
            </button>
            <button
              type="button"
              disabled={authLoading}
              onClick={handleGoogleRedirectLogin}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-xs font-semibold text-[#0C2326] hover:bg-[#D4AF37]/40 cursor-pointer disabled:opacity-50"
            >
              Entrar via redirecionamento (se o pop-up estiver bloqueado)
            </button>
            <button
              type="button"
              onClick={onBackToPublic}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37] text-xs font-semibold text-[#0C2326] hover:bg-[#D4AF37]/35 cursor-pointer"
            >
              Voltar à página do participante
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isAuthorizedAdmin === null) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center text-sm text-[#4A6569]">
        Verificando credenciais administrativas...
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#07565F]">
            Painel Administrativo · {user.email}
          </p>
          <h1 className="text-2xl sm:text-3xl font-display font-semibold text-[#0C2326]">
            Gestão da Campanha
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('settings')}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
            Configurações da Rifa
          </button>
          <button
            type="button"
            onClick={onOpenLiveScreen}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Tv className="w-4 h-4" />
            Tela de Apuração (Live)
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-xs font-semibold text-[#0C2326] hover:bg-[#D4AF37]/40 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </div>

      {!campaign.numbersInitialized && (
        <div className="border border-[#D4AF37] bg-[#D4AF37]/15 rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#0C2326]">
              Inicialização da Grade na Nuvem
            </h2>
            <p className="text-xs text-[#4A6569]">
              Clique abaixo para gravar a campanha inicial (modo demonstração) e os 200 números (001 a 200) no Firebase Firestore.
            </p>
          </div>
          <button
            type="button"
            disabled={busyActionId === 'init' || !isConnected}
            onClick={() =>
              runAction(
                'init',
                () =>
                  initializeCampaignInCloud({
                    uid: user.uid,
                    email: user.email || '',
                    name: user.displayName,
                  }),
                'Campanha e 200 números inicializados com sucesso no Firestore.'
              )
            }
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors shrink-0 cursor-pointer disabled:opacity-50"
          >
            {busyActionId === 'init' ? 'Inicializando...' : 'Inicializar 200 Números na Nuvem'}
          </button>
        </div>
      )}

      {actionBanner && (
        <div
          className={`rounded-xl px-4 py-3 text-sm border flex items-center justify-between gap-3 ${
            actionBanner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <span>{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="px-2.5 py-1 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold shrink-0 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Navigation Tabs (fully visible without horizontal clipping on mobile) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5 p-1.5 bg-[#D4AF37]/15 rounded-xl">
        {(
          [
            { id: 'overview', label: 'Visão Geral e Grade', icon: SlidersHorizontal },
            {
              id: 'reservations',
              label: `Reservas (${reservations.length})`,
              icon: ClipboardCheck,
            },
            { id: 'settings', label: 'Configurações', icon: Settings },
            { id: 'admins', label: 'Administradores', icon: Users },
            { id: 'draw', label: 'Apuração e Resultados', icon: Award },
            { id: 'audit', label: 'Auditoria', icon: History },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-1.5 transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-[#D4AF37] text-[#0C2326] shadow-xs'
                  : 'text-[#0C2326]/80 hover:bg-[#D4AF37]/30'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="border border-slate-200 rounded-2xl p-4 bg-white">
              <p className="text-xs text-[#4A6569]">Arrecadado confirmado</p>
              <p className="text-2xl font-mono font-bold text-[#07565F] tabular-nums mt-1">
                {formatBRL(kpis.totalConfirmedRevenue)}
              </p>
              <p className="text-xs text-[#4A6569] mt-1 tabular-nums">{kpis.paid} números pagos</p>
            </div>

            <div className="border border-slate-200 rounded-2xl p-4 bg-white">
              <p className="text-xs text-[#4A6569]">Em análise / reservado</p>
              <p className="text-2xl font-mono font-bold text-[#9A7B16] tabular-nums mt-1">
                {formatBRL(kpis.totalPendingRevenue)}
              </p>
              <p className="text-xs text-[#4A6569] mt-1 tabular-nums">
                {kpis.pendingReview} em análise · {kpis.reserved} aguardando
              </p>
            </div>

            <div className="border border-slate-200 rounded-2xl p-4 bg-white">
              <p className="text-xs text-[#4A6569]">Disponíveis</p>
              <p className="text-2xl font-mono font-bold text-[#16B8BA] tabular-nums mt-1">
                {kpis.available}
              </p>
              <p className="text-xs text-[#4A6569] mt-1">de 200 números</p>
            </div>

            <div className="border border-slate-200 rounded-2xl p-4 bg-white space-y-2">
              <p className="text-xs text-[#4A6569]">Reservas expiradas (&gt;48h)</p>
              <p className="text-2xl font-mono font-bold text-rose-600 tabular-nums">
                {kpis.expiredCount}
              </p>
              <button
                type="button"
                disabled={kpis.expiredCount === 0 || busyActionId === 'release' || !isConnected}
                onClick={() =>
                  runAction(
                    'release',
                    async () => {
                      await releaseExpiredReservations(numbers, nowMs, {
                        uid: user.uid,
                        email: user.email || '',
                      });
                    },
                    'Números com reserva expirada (>48h) liberados com sucesso.'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] disabled:opacity-40 cursor-pointer"
              >
                Liberar expirados
              </button>
            </div>
          </div>

          <div className="border border-slate-200 rounded-2xl p-5 bg-white space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                  Inspeção da Grade (clique em um número)
                </h2>
                <p className="text-xs text-[#4A6569]">
                  Consulte rapidamente o titular de qualquer número reservado, em análise ou pago.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {campaign.demoMode && campaign.numbersInitialized && (
                  <button
                    type="button"
                    disabled={busyActionId === 'reset-demo' || startingNewRaffle || !isConnected}
                    onClick={() =>
                      runAction(
                        'reset-demo',
                        async () => {
                          await resetDemoNumbersInCloud({
                            uid: user.uid,
                            email: user.email || '',
                          });
                          clearLocalCycleUiState();
                        },
                        'Grade demo, lista de compradores, reservas, valores, apuração e auditoria atual zerados com sucesso.'
                      )
                    }
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reiniciar grade demo
                  </button>
                )}

                {campaign.numbersInitialized && (
                  <button
                    type="button"
                    disabled={busyActionId !== null || startingNewRaffle || !isConnected}
                    onClick={handleOpenNewRafflePanel}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Award className="w-3.5 h-3.5" />
                    Iniciar nova rifa
                  </button>
                )}
              </div>
            </div>

            {newRafflePanelOpen && (
              <div className="border border-[#D4AF37] bg-[#D4AF37]/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-display font-semibold text-[#0C2326]">
                      Iniciar Nova Rifa (Encerramento da Campanha Atual)
                    </h3>
                    <p className="text-xs text-[#4A6569] mt-0.5">
                      Zera os 200 números, a lista de compradores/reservas, os valores arrecadados, o resultado anterior e a auditoria da campanha atual para iniciar uma nova rifa.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div
                    className={`rounded-xl border p-3.5 space-y-1.5 ${
                      drawResult?.published && drawResult.winners?.length >= 3
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-rose-50 border-rose-200'
                    }`}
                  >
                    <p className="font-semibold text-[#0C2326] flex items-center gap-1.5">
                      {drawResult?.published && drawResult.winners?.length >= 3 ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                      )}
                      1. Números sorteados registrados
                    </p>
                    {drawResult?.published && drawResult.winners?.length >= 3 ? (
                      <p className="text-emerald-900">
                        Apuração concluída:{' '}
                        <strong>
                          {drawResult.winners.map((w) => `${w.rank}º: ${w.winningNumber}`).join(' · ')}
                        </strong>
                        {drawResult.methodReference ? ` (${drawResult.methodReference})` : ''}.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-rose-800">
                          É obrigatório registrar os números sorteados antes de iniciar uma nova rifa.
                        </p>
                        <button
                          type="button"
                          onClick={() => setTab('draw')}
                          className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0C2326] font-semibold cursor-pointer"
                        >
                          Ir para Apuração e Resultados
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                    <p className="font-semibold text-[#0C2326] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#07565F] shrink-0" />
                      2. Auditoria e valores a zerar
                    </p>
                    <p className="text-[#4A6569]">
                      Dados atuais: <strong>{reservations.length} reserva(s)</strong> ·{' '}
                      <strong>{kpis.paid} pago(s)</strong> ·{' '}
                      <strong>{formatBRL(kpis.totalConfirmedRevenue)}</strong> confirmados ·{' '}
                      <strong>{currentCycleAuditLogs.length} evento(s)</strong> na auditoria.
                    </p>
                    <p className="text-[#4A6569]">
                      {latestConsolidationLog
                        ? `Lista consolidada em ${latestConsolidationLog.createdAt ? formatDateTimeBR(latestConsolidationLog.createdAt.toDate()) : '-'}.`
                        : 'Confira os registros na aba Auditoria antes de confirmar.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('audit')}
                      className="px-3 py-1.5 rounded-lg bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] font-semibold cursor-pointer"
                    >
                      Conferir aba Auditoria
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#0C2326] mb-1">
                      Nome da nova rifa (opcional manter o atual)
                    </label>
                    <input
                      type="text"
                      value={nextRaffleTitle}
                      onChange={(e) => setNextRaffleTitle(e.target.value)}
                      maxLength={120}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#0C2326] mb-1">
                      Finalidade / motivo da nova arrecadação
                    </label>
                    <input
                      type="text"
                      value={nextRafflePurpose}
                      onChange={(e) => setNextRafflePurpose(e.target.value)}
                      maxLength={500}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-[#0C2326] bg-white border border-slate-200 rounded-xl p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={auditOkChecked}
                    onChange={(e) => setAuditOkChecked(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#07565F]"
                  />
                  <span>
                    <strong>Dou OK na auditoria:</strong> confirmo que a rifa anterior foi encerrada, auditada e teve seus números sorteados registrados, autorizando zerar a grade de 200 números, compradores, reservas, valores, o resultado anterior e a auditoria da rifa atual para iniciar uma nova rifa.
                  </span>
                </label>

                {newRaffleError && (
                  <div
                    role="alert"
                    className="rounded-xl px-3.5 py-2.5 text-xs border bg-rose-50 border-rose-200 text-rose-700 font-medium"
                  >
                    {newRaffleError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={
                      !drawResult?.published ||
                      (drawResult.winners?.length ?? 0) < 3 ||
                      !auditOkChecked ||
                      startingNewRaffle ||
                      !isConnected
                    }
                    onClick={handleStartNewRaffle}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${startingNewRaffle ? 'animate-spin' : ''}`} />
                    {startingNewRaffle
                      ? 'Zerando campanha anterior e iniciando nova rifa...'
                      : 'Confirmar OK na auditoria e iniciar nova rifa'}
                  </button>
                  <button
                    type="button"
                    disabled={startingNewRaffle}
                    onClick={() => {
                      setNewRafflePanelOpen(false);
                      setNewRaffleError('');
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 cursor-pointer disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
              {numbers.map((n) => {
                const isExpired =
                  n.status === 'reserved' && n.reservedUntil && n.reservedUntil.toMillis() <= nowMs;
                let cls = 'bg-[#16B8BA] text-white';
                if (n.status === 'paid') cls = 'bg-slate-300 text-slate-800';
                else if (n.status === 'pending_review') cls = 'bg-[#D4AF37] text-[#0C2326] ring-2 ring-[#07565F]';
                else if (n.status === 'reserved' && !isExpired) cls = 'bg-[#D4AF37] text-[#0C2326]';
                else if (isExpired) cls = 'bg-rose-100 text-rose-800 border border-rose-300';

                return (
                  <button
                    key={n.code}
                    type="button"
                    onClick={() => setInspectNumberCode(n.code)}
                    className={`min-h-[40px] rounded-lg font-mono text-xs font-semibold tabular-nums cursor-pointer ${cls} ${
                      inspectNumberCode === n.code ? 'ring-2 ring-offset-1 ring-[#0C2326]' : ''
                    }`}
                  >
                    {n.code}
                  </button>
                );
              })}
            </div>

            {inspectNumberCode && (
              <div className="border-t border-slate-200 pt-4 text-sm">
                <p className="font-semibold text-[#0C2326]">
                  Detalhes do número {inspectNumberCode}:
                </p>
                {inspectedReservation ? (
                  <div className="mt-2 bg-[#F8FAFB] border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <p className="text-sm font-semibold text-[#0C2326]">
                        {inspectedReservation.fullName}
                      </p>
                      <p className="text-[#4A6569] font-mono">
                        WhatsApp: {inspectedReservation.whatsappDisplay}
                      </p>
                      <p className="text-[#4A6569]">
                        Números da reserva: {inspectedReservation.numbers.join(', ')} ·{' '}
                        {formatBRL(inspectedReservation.totalAmount)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setResSearch(inspectedReservation.fullName);
                        setTab('reservations');
                      }}
                      className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] cursor-pointer shrink-0"
                    >
                      Gerenciar na aba Reservas
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-[#4A6569] mt-1">
                    Número disponível sem reserva ativa vinculada.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: RESERVATIONS & MANUAL C6 BANK CONFIRMATION */}
      {tab === 'reservations' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 justify-between">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#D4AF37]/15 rounded-xl">
              {(
                [
                  { id: 'all', label: 'Todas' },
                  { id: 'pending_review', label: 'Em análise' },
                  { id: 'reserved', label: 'Aguardando Pix' },
                  { id: 'paid', label: 'Confirmadas' },
                  { id: 'cancelled', label: 'Canceladas' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setResFilter(f.id)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    resFilter === f.id
                      ? 'bg-[#D4AF37] text-[#0C2326] shadow-xs'
                      : 'text-[#0C2326]/75 hover:bg-[#D4AF37]/30'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={resSearch}
              onChange={(e) => setResSearch(e.target.value)}
              placeholder="Filtrar por nome, WhatsApp ou número..."
              className="min-h-[40px] sm:w-72 px-3.5 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
            />
          </div>

          <div className="space-y-3">
            {filteredReservations.map((res) => {
              const remainingMs = res.reservedUntil ? res.reservedUntil.toMillis() - nowMs : 0;
              const isBusy = busyActionId === res.reservationId;

              return (
                <div
                  key={res.reservationId}
                  className="border border-slate-200 rounded-2xl p-4 sm:p-5 bg-white space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[#0C2326]">
                          {res.fullName}
                        </h3>
                        <span className="text-xs font-medium text-[#4A6569]">
                          ·{' '}
                          {res.status === 'pending_review'
                            ? 'Pagamento informado (conferir extrato C6 Bank)'
                            : res.status === 'paid'
                              ? 'Pagamento confirmado'
                              : res.status === 'reserved'
                                ? 'Reservado (aguardando Pix)'
                                : res.status === 'cancelled'
                                  ? 'Cancelado'
                                  : 'Expirado'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#4A6569] mt-1">
                        <a
                          href={`https://wa.me/55${res.whatsappNormalized}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-[#07565F] hover:underline inline-flex items-center gap-1"
                        >
                          WhatsApp: {res.whatsappDisplay}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <span>
                          Reserva: {res.reservedAt ? formatDateTimeBR(res.reservedAt.toDate()) : '-'}
                        </span>
                        {res.status === 'reserved' && (
                          <span className="font-mono text-[#9A7B16] inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Restante: {formatCountdown(remainingMs)}
                          </span>
                        )}
                        {res.paymentDeclaredAt && (
                          <span>
                            Informado em: {formatDateTimeBR(res.paymentDeclaredAt.toDate())}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="text-lg font-mono font-bold text-[#07565F] tabular-nums">
                        {formatBRL(res.totalAmount)}
                      </p>
                      <p className="text-xs text-[#4A6569]">
                        {res.numbers.length} {res.numbers.length === 1 ? 'número' : 'números'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {res.numbers.map((num) => (
                      <span
                        key={num}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono text-xs font-semibold text-[#0C2326] tabular-nums"
                      >
                        {num}
                      </span>
                    ))}
                  </div>

                  {res.confirmedAt && (
                    <p className="text-xs text-emerald-700">
                      Confirmado em {formatDateTimeBR(res.confirmedAt.toDate())} por{' '}
                      {res.confirmedByEmail}
                    </p>
                  )}

                  {res.cancelReason && (
                    <p className="text-xs text-rose-700">Motivo do cancelamento: {res.cancelReason}</p>
                  )}

                  {(res.status === 'reserved' || res.status === 'pending_review') && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={isBusy || !isConnected}
                        onClick={() =>
                          runAction(
                            res.reservationId,
                            () =>
                              confirmPaymentAtomic(res, {
                                uid: user.uid,
                                email: user.email || '',
                              }),
                            `Pagamento confirmado para ${res.fullName} (${res.numbers.join(', ')}).`
                          )
                        }
                        className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isBusy ? 'Processando...' : 'Confirmar Pagamento (Extrato C6)'}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || !isConnected}
                        onClick={() =>
                          runAction(
                            res.reservationId,
                            () =>
                              cancelReservationAtomic(
                                res,
                                'Cancelamento administrativo após conferência',
                                { uid: user.uid, email: user.email || '' }
                              ),
                            `Reserva de ${res.fullName} cancelada e números liberados.`
                          )
                        }
                        className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Cancelar Reserva
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {filteredReservations.length === 0 && (
              <div className="border border-slate-200 rounded-2xl p-8 text-center text-sm text-[#4A6569] bg-white">
                Nenhuma reserva encontrada neste filtro.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CAMPAIGN SETTINGS */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} noValidate className="space-y-6">
          {hasUnsavedChanges && (
            <div className="border border-[#D4AF37] bg-[#D4AF37]/15 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#0C2326]">
              <span className="font-semibold">
                Você possui alterações não salvas. Clique em "Salvar alterações" para gravar no Firestore.
              </span>
              <button
                type="button"
                onClick={() => {
                  setDraftConfig(campaign);
                  setTicketPriceInput(String(campaign.ticketPrice));
                  setPendingImages({});
                  setHasUnsavedChanges(false);
                  setSettingsFeedback(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0C2326] font-semibold hover:bg-[#C29E2B] cursor-pointer"
              >
                Descartar rascunho
              </button>
            </div>
          )}

          {/* Section 1: Campaign Identity */}
          <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-5">
            <h2 className="text-lg font-display font-semibold text-[#0C2326]">
              1. Identidade da Campanha
            </h2>

            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Nome da rifa
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={draftConfig.title}
                  onChange={(e) => updateDraft((p) => ({ ...p, title: e.target.value }))}
                  placeholder="Ex.: Rifa Solidária – Ilê Ìṣọ̀kan"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Motivo ou finalidade da arrecadação
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={draftConfig.purpose || ''}
                  onChange={(e) => updateDraft((p) => ({ ...p, purpose: e.target.value }))}
                  placeholder="Ex.: Manutenção das atividades culturais e sociais do Ilê"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Subtítulo e descrição da campanha
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={draftConfig.subtitle || ''}
                  onChange={(e) => updateDraft((p) => ({ ...p, subtitle: e.target.value }))}
                  placeholder="Descreva a campanha para os participantes..."
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            {/* Logo Config (URL or Device Photo Upload with Compression or Built-in or Delete) */}
            <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-start gap-4">
              {resolvePreviewImage(draftConfig.logoUrl, 'logo') ? (
                <img
                  src={resolvePreviewImage(draftConfig.logoUrl, 'logo')}
                  alt="Logomarca"
                  className="w-20 h-20 rounded-xl object-cover border border-slate-200 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-20 h-20 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                  <ImageOff className="w-6 h-6" />
                </div>
              )}

              <div className="flex-1 space-y-2.5">
                <label className="block text-xs font-medium text-[#0C2326]">
                  Logomarca da instituição (URL externa ou foto do computador/celular)
                </label>
                <input
                  type="text"
                  value={draftConfig.logoUrl?.startsWith('cloud:') ? '' : draftConfig.logoUrl || ''}
                  onChange={(e) => handleClearOrExternalImage('logo', e.target.value)}
                  placeholder={
                    draftConfig.logoUrl?.startsWith('cloud:')
                      ? 'Imagem enviada do dispositivo (salva em documento separado no Firestore)'
                      : 'Cole a URL externa da imagem (https://...)'
                  }
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <label className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {imageUploadBusy === 'logo' ? 'Comprimindo...' : 'Selecionar foto do dispositivo'}
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      disabled={imageUploadBusy !== null}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        handleLocalImageSelect('logo', file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      handleClearOrExternalImage('logo', DEFAULT_CAMPAIGN_CONFIG.logoUrl || '')
                    }
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] cursor-pointer"
                  >
                    Usar imagem padrão
                  </button>
                  <button
                    type="button"
                    onClick={() => handleClearOrExternalImage('logo', '')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir logomarca
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Four Prizes */}
          <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-4">
            <div>
              <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                2. Configuração dos Quatro Prêmios
              </h2>
              <p className="text-xs text-[#4A6569] mt-0.5">
                Edite nome, descrição e imagem por URL externa ou enviando uma foto do computador/celular (comprimida automaticamente no Firestore).
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
              {draftConfig.prizes.map((prize, idx) => {
                const imgId: CampaignImageId =
                  idx === 0 ? 'prize_1' : idx === 1 ? 'prize_2' : idx === 2 ? 'prize_3' : 'prize_4';
                const defaultImg = DEFAULT_CAMPAIGN_CONFIG.prizes[idx]?.imageUrl || '';
                const previewSrc = resolvePreviewImage(prize.imageUrl, imgId);

                return (
                  <div
                    key={prize.rank}
                    className="border border-slate-200 rounded-xl p-4 flex flex-col gap-3 bg-[#F8FAFB] h-full"
                  >
                    <p className="text-xs font-semibold text-[#9A7B16]">{prize.rank}º Prêmio</p>
                    <div className="aspect-[4/5] w-full shrink-0 rounded-lg overflow-hidden bg-white border border-slate-200 flex items-center justify-center relative">
                      {previewSrc ? (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPrizePreview({
                              rank: prize.rank,
                              title: prize.title || `${prize.rank}º Prêmio`,
                              description: prize.description,
                              imageUrl: previewSrc,
                            })
                          }
                          aria-label={`Ampliar imagem do ${prize.rank}º prêmio`}
                          className="w-full h-full flex items-center justify-center bg-white p-1.5 cursor-zoom-in group focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D4AF37]"
                        >
                          <img
                            src={previewSrc}
                            alt={prize.title || `${prize.rank}º Prêmio`}
                            className="w-full h-full object-contain object-center transition-transform duration-200 group-hover:scale-[1.02]"
                            referrerPolicy="no-referrer"
                          />
                          <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-white/95 border border-slate-200 text-[#0C2326] text-[11px] font-medium inline-flex items-center gap-1 shadow-xs pointer-events-none">
                            <Maximize2 className="w-3 h-3 text-[#07565F]" />
                            Ampliar
                          </span>
                        </button>
                      ) : (
                        <div className="text-xs text-slate-500 flex flex-col items-center gap-1 p-4">
                          <ImageOff className="w-6 h-6" />
                          <span>Sem imagem</span>
                        </div>
                      )}
                    </div>

                    <input
                      type="text"
                      value={prize.imageUrl?.startsWith('cloud:') ? '' : prize.imageUrl}
                      onChange={(e) => handleClearOrExternalImage(imgId, e.target.value)}
                      placeholder={
                        prize.imageUrl?.startsWith('cloud:')
                          ? 'Foto enviada do dispositivo (documento separado)'
                          : 'URL externa da imagem (https://...)'
                      }
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />

                    <div className="flex flex-wrap gap-1.5">
                      <label className="w-full min-h-[36px] px-2.5 py-1 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center justify-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        {imageUploadBusy === imgId ? 'Comprimindo...' : 'Selecionar foto do dispositivo'}
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          disabled={imageUploadBusy !== null}
                          onChange={(e) => {
                            const file = e.target.files?.[0] || null;
                            handleLocalImageSelect(imgId, file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleClearOrExternalImage(imgId, defaultImg)}
                        className="flex-1 min-h-[34px] px-2.5 py-1 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] cursor-pointer"
                      >
                        Imagem padrão
                      </button>
                      <button
                        type="button"
                        onClick={() => handleClearOrExternalImage(imgId, '')}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Excluir foto
                      </button>
                    </div>

                    <input
                      type="text"
                      maxLength={200}
                      value={prize.title}
                      onChange={(e) => {
                        updateDraft((prev) => {
                          const next = [...prev.prizes] as CampaignConfig['prizes'];
                          next[idx] = { ...next[idx], title: e.target.value };
                          return { ...prev, prizes: next };
                        });
                      }}
                      placeholder="Nome do prêmio"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={prize.description}
                      onChange={(e) => {
                        updateDraft((prev) => {
                          const next = [...prev.prizes] as CampaignConfig['prizes'];
                          next[idx] = { ...next[idx], description: e.target.value };
                          return { ...prev, prizes: next };
                        });
                      }}
                      placeholder="Descrição individual do prêmio"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />

                    <button
                      type="button"
                      onClick={() => {
                        updateDraft((prev) => {
                          const next = [...prev.prizes] as CampaignConfig['prizes'];
                          next[idx] = { ...next[idx], title: '', description: '' };
                          return { ...prev, prizes: next };
                        });
                      }}
                      className="w-full min-h-[34px] px-2.5 py-1 rounded-lg bg-[#D4AF37]/20 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/35 cursor-pointer"
                    >
                      Limpar textos deste prêmio
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Financial Settings + Auto Live Pix QR Code Preview */}
          <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-5">
            <div>
              <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                3. Configurações Financeiras e Pix
              </h2>
              <p className="text-xs text-[#4A6569] mt-0.5">
                Qualquer alteração nos dados financeiros gera automaticamente um novo QR Code Pix válido.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Valor individual de cada número (R$)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={ticketPriceInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTicketPriceInput(val);
                    const parsed = Number(val.replace(',', '.'));
                    updateDraft((p) => ({
                      ...p,
                      ticketPrice: Number.isFinite(parsed) && parsed > 0 ? parsed : p.ticketPrice,
                    }));
                  }}
                  placeholder="Ex.: 20.00"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Tipo de chave Pix
                </label>
                <select
                  value={draftConfig.pixKeyType || 'email'}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, pixKeyType: e.target.value as PixKeyType }))
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm"
                >
                  <option value="email">E-mail</option>
                  <option value="cpf">CPF</option>
                  <option value="cnpj">CNPJ</option>
                  <option value="phone">Telefone</option>
                  <option value="random">Chave aleatória (EVP)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Chave Pix
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={draftConfig.pixKey}
                  onChange={(e) => updateDraft((p) => ({ ...p, pixKey: e.target.value }))}
                  placeholder="Informe a chave Pix oficial"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Nome do beneficiário
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={draftConfig.pixMerchantName}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, pixMerchantName: e.target.value }))
                  }
                  placeholder="Ex.: ILE ISOKAN"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Cidade do beneficiário
                </label>
                <input
                  type="text"
                  maxLength={30}
                  value={draftConfig.pixMerchantCity}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, pixMerchantCity: e.target.value }))
                  }
                  placeholder="Ex.: SALVADOR"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="pt-2">
              <p className="text-xs font-semibold text-[#07565F] mb-2">
                Pré-visualização automática do QR Code Pix (referente a 1 número):
              </p>
              <PixQrCard
                pixKey={draftConfig.pixKey}
                pixKeyType={draftConfig.pixKeyType}
                merchantName={draftConfig.pixMerchantName}
                merchantCity={draftConfig.pixMerchantCity}
                amount={
                  Number.isFinite(Number(ticketPriceInput.replace(',', '.'))) &&
                  Number(ticketPriceInput.replace(',', '.')) > 0
                    ? Number(ticketPriceInput.replace(',', '.'))
                    : draftConfig.ticketPrice
                }
                txid="PREVIEWADMIN"
                demoMode={draftConfig.demoMode}
              />
            </div>
          </div>

          {/* Section 4: Campaign Info, Dates, Instagram & Legal Mode */}
          <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-5">
            <h2 className="text-lg font-display font-semibold text-[#0C2326]">
              4. Informações da Campanha, Apuração e Instagram
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Data e horário da apuração
                </label>
                <input
                  type="datetime-local"
                  value={draftConfig.drawDateTimeIso || ''}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, drawDateTimeIso: e.target.value }))
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Perfil do Instagram (ex.: @ileisokan)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={draftConfig.instagramHandle || ''}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, instagramHandle: e.target.value }))
                  }
                  placeholder="@ileisokan"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Link do Instagram do Ilê
                </label>
                <div className="relative">
                  <Instagram className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={500}
                    value={draftConfig.instagramUrl || ''}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, instagramUrl: e.target.value }))
                    }
                    placeholder="https://instagram.com/ileisokan ou @ileisokan"
                    className="w-full min-h-[42px] pl-9 pr-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Método de apuração
                </label>
                <input
                  type="text"
                  maxLength={600}
                  value={draftConfig.drawMethodText || ''}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, drawMethodText: e.target.value }))
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Regulamento completo da campanha
                </label>
                <textarea
                  rows={5}
                  maxLength={6000}
                  value={draftConfig.regulationText || ''}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, regulationText: e.target.value }))
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs leading-relaxed"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-4">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftConfig.campaignClosed}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, campaignClosed: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[#D4AF37]"
                />
                <span className="text-sm font-medium text-[#0C2326]">
                  Encerrar participações (impede novas reservas na grade pública)
                </span>
              </label>

              <div className="border border-[#D4AF37]/50 bg-[#D4AF37]/10 rounded-xl p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#7C620F] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#0C2326]">
                      Status Legal: {draftConfig.demoMode ? 'Modo Demonstração' : 'Campanha Oficial Ativa'}
                    </p>
                    <p className="text-xs text-[#4A6569]">
                      A ativação da campanha oficial exige regularização legal, validação da conta recebedora e regulamento aprovado.
                    </p>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-[#0C2326] pl-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftConfig.legalCompliance?.regulationsApproved)}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          legalCompliance: {
                            regulationsApproved: e.target.checked,
                            bankAccountValidated: Boolean(p.legalCompliance?.bankAccountValidated),
                            legalAuthorizationConfirmed: Boolean(
                              p.legalCompliance?.legalAuthorizationConfirmed
                            ),
                            authorizationReference: p.legalCompliance?.authorizationReference || '',
                          },
                        }))
                      }
                      className="w-4 h-4 accent-[#D4AF37]"
                    />
                    <span>Regulamento autorizado conferido e publicado</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftConfig.legalCompliance?.bankAccountValidated)}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          legalCompliance: {
                            regulationsApproved: Boolean(p.legalCompliance?.regulationsApproved),
                            bankAccountValidated: e.target.checked,
                            legalAuthorizationConfirmed: Boolean(
                              p.legalCompliance?.legalAuthorizationConfirmed
                            ),
                            authorizationReference: p.legalCompliance?.authorizationReference || '',
                          },
                        }))
                      }
                      className="w-4 h-4 accent-[#D4AF37]"
                    />
                    <span>Chave Pix e conta recebedora validadas</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftConfig.legalCompliance?.legalAuthorizationConfirmed)}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          legalCompliance: {
                            regulationsApproved: Boolean(p.legalCompliance?.regulationsApproved),
                            bankAccountValidated: Boolean(p.legalCompliance?.bankAccountValidated),
                            legalAuthorizationConfirmed: e.target.checked,
                            authorizationReference: p.legalCompliance?.authorizationReference || '',
                          },
                        }))
                      }
                      className="w-4 h-4 accent-[#D4AF37]"
                    />
                    <span>Regularização legal da campanha emitida e validada</span>
                  </label>

                  <input
                    type="text"
                    value={draftConfig.legalCompliance?.authorizationReference || ''}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        legalCompliance: {
                          regulationsApproved: Boolean(p.legalCompliance?.regulationsApproved),
                          bankAccountValidated: Boolean(p.legalCompliance?.bankAccountValidated),
                          legalAuthorizationConfirmed: Boolean(
                            p.legalCompliance?.legalAuthorizationConfirmed
                          ),
                          authorizationReference: e.target.value,
                        },
                      }))
                    }
                    placeholder="Número ou referência da autorização legal"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />

                  <label className="flex items-center gap-2 pt-2 font-semibold text-[#07565F] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!draftConfig.demoMode}
                      onChange={(e) =>
                        updateDraft((p) => ({ ...p, demoMode: !e.target.checked }))
                      }
                      className="w-4 h-4 accent-[#D4AF37]"
                    />
                    <span>Ativar campanha oficial (desativar modo demonstração)</span>
                  </label>
                </div>
              </div>
            </div>

            {settingsFeedback && (
              <div
                role="status"
                className={`rounded-xl px-4 py-3 text-xs sm:text-sm border ${
                  settingsFeedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {settingsFeedback.text}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={savingSettings || !isConnected || imageUploadBusy !== null}
                className="min-h-[48px] px-7 py-3 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {savingSettings ? 'Salvando alterações no Firestore...' : 'Salvar alterações'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 4: INDIVIDUAL GOOGLE ADMIN AUTHORIZATION */}
      {tab === 'admins' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddAdmin}
            className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-4"
          >
            <div>
              <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                Autorizar Novo Administrador (Login Google)
              </h2>
              <p className="text-xs text-[#4A6569] mt-0.5">
                Informe o e-mail Google exato da pessoa que terá permissão administrativa.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Nome do responsável
                </label>
                <input
                  type="text"
                  required
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  placeholder="Ex.: Tesouraria Ilê Ìṣọ̀kan"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  E-mail da conta Google
                </label>
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="nome@gmail.com"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingAdmin || !isConnected}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-4 h-4" />
              {savingAdmin ? 'Autorizando...' : 'Autorizar Administrador'}
            </button>
          </form>

          <div className="border border-slate-200 rounded-2xl bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-[#0C2326]">
                Administradores Autorizados
              </h3>
            </div>
            <div className="divide-y divide-slate-100">
              <div className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-semibold text-[#0C2326]">Administrador Principal</p>
                  <p className="text-[#4A6569]">but.metabolismo.ufs@gmail.com</p>
                </div>
                <span className="text-[#07565F] font-semibold">Titular</span>
              </div>

              {adminEmails.map((adm) => (
                <div
                  key={adm.email}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#0C2326]">{adm.name}</p>
                    <p className="text-[#4A6569]">
                      {adm.email} · Autorizado por {adm.addedByEmail}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyActionId === adm.email || !isConnected}
                    onClick={() =>
                      runAction(
                        adm.email,
                        () =>
                          revokeAdminEmail(adm.email, {
                            uid: user.uid,
                            email: user.email || '',
                          }),
                        `Acesso revogado para ${adm.email}.`
                      )
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 cursor-pointer"
                  >
                    Revogar acesso
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: DRAW RESULTS */}
      {tab === 'draw' && (
        <div className="space-y-6">
          <section className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                  Números elegíveis para apuração
                </h2>
                <p className="text-xs text-[#4A6569] mt-0.5">
                  Consulta direta ao Firestore considerando exclusivamente números e reservas com status pago (sem nomes, telefones ou dados pessoais).
                </p>
              </div>
              <button
                type="button"
                disabled={loadingEligible || !isConnected}
                onClick={loadEligibleNumbers}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingEligible ? 'animate-spin' : ''}`} />
                {loadingEligible ? 'Consultando Firestore...' : 'Atualizar consulta'}
              </button>
            </div>

            {eligibleError && (
              <div
                role="alert"
                className="rounded-xl px-4 py-3 text-xs border bg-rose-50 border-rose-200 text-rose-700 font-medium"
              >
                {eligibleError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl p-4">
                <p className="text-xs font-medium text-emerald-900">
                  Quantidade total de números pagos
                </p>
                <p className="text-2xl font-display font-bold text-[#0C2326] mt-1 tabular-nums">
                  {eligibleReport ? eligibleReport.totalPaid : '—'}
                </p>
              </div>
              <div className="border border-slate-200 bg-[#F8FAFB] rounded-xl p-4">
                <p className="text-xs font-medium text-[#4A6569]">
                  Quantidade de números não pagos
                </p>
                <p className="text-2xl font-display font-bold text-[#0C2326] mt-1 tabular-nums">
                  {eligibleReport ? eligibleReport.totalUnpaid : '—'}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#0C2326]">
                  Lista completa dos números com pagamento confirmado
                </p>
                {eligibleReport && (
                  <span className="text-[11px] text-[#4A6569] tabular-nums">
                    Última consulta direta: {formatDateTimeBR(new Date(eligibleReport.checkedAtIso))}
                  </span>
                )}
              </div>

              {loadingEligible && !eligibleReport ? (
                <p className="text-xs text-[#4A6569] bg-[#F8FAFB] border border-slate-200 rounded-xl p-4">
                  Consultando números e reservas confirmadas diretamente no Firestore...
                </p>
              ) : eligibleReport && eligibleReport.paidCodes.length > 0 ? (
                <div className="border border-slate-200 rounded-xl bg-[#F8FAFB] p-4 space-y-3">
                  <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
                    {eligibleReport.paidCodes.map((code) => (
                      <span
                        key={code}
                        className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-[#0C2326] font-mono text-xs font-semibold tabular-nums"
                      >
                        {code}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs font-mono text-[#4A6569] break-words pt-2 border-t border-slate-200 select-all">
                    {formatPaidNumbersCommaList(eligibleReport.paidCodes)}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-[#4A6569] bg-[#F8FAFB] border border-slate-200 rounded-xl p-4">
                  Nenhum número com pagamento confirmado encontrado no Firestore até o momento.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!eligibleReport || eligibleReport.paidCodes.length === 0 || loadingEligible}
                onClick={handleCopyPaidNumbers}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {copiedPaidList ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedPaidList ? 'Números copiados!' : 'Copiar números pagos'}
              </button>

              <button
                type="button"
                disabled={!eligibleReport || eligibleReport.paidCodes.length === 0 || loadingEligible}
                onClick={handleExportPaidCsv}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                Exportar números pagos em CSV
              </button>

              <button
                type="button"
                disabled={
                  !campaign.campaignClosed ||
                  consolidatingList ||
                  loadingEligible ||
                  !isConnected
                }
                onClick={handleConsolidateEligibleList}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                {consolidatingList ? 'Consolidando...' : 'Consolidar lista definitiva'}
              </button>
            </div>

            {!campaign.campaignClosed && (
              <p className="text-xs text-[#4A6569] bg-amber-50/80 border border-amber-200 rounded-xl px-3.5 py-2.5">
                Para habilitar a consolidação definitiva para auditoria, encerre primeiro a campanha na aba{' '}
                <strong>Configurações</strong> (campo <em>&quot;Encerrar participações da campanha&quot;</em>).
              </p>
            )}

            {consolidationFeedback && (
              <div
                role="alert"
                className={`rounded-xl px-4 py-3 text-xs border font-medium ${
                  consolidationFeedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {consolidationFeedback.text}
              </div>
            )}

            {latestConsolidationLog && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs space-y-1">
                <p className="font-semibold text-emerald-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  Última consolidação auditada registrada em{' '}
                  {latestConsolidationLog.createdAt
                    ? formatDateTimeBR(latestConsolidationLog.createdAt.toDate())
                    : '-'}
                </p>
                <p className="text-[#0C2326]">{latestConsolidationLog.details}</p>
                <p className="text-[#4A6569]">Responsável: {latestConsolidationLog.actorEmail}</p>
              </div>
            )}
          </section>

          <form onSubmit={handlePublishDraw} className="space-y-6">
          <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                  Registro Oficial da Apuração
                </h2>
                <p className="text-xs text-[#4A6569]">
                  Os resultados são gravados permanentemente com data, hora e administrador responsável.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenLiveScreen}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Tv className="w-4 h-4" />
                Abrir Tela de Apuração (Live)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Método autorizado previsto em regulamento
                </label>
                <input
                  type="text"
                  required
                  value={drawMethod}
                  onChange={(e) => setDrawMethod(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Concurso / Referência oficial (ex.: Loteria Federal nº 5920)
                </label>
                <input
                  type="text"
                  required
                  value={drawMethodRef}
                  onChange={(e) => setDrawMethodRef(e.target.value)}
                  placeholder="Informe o concurso ou registro da extração"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {(() => {
                const slots = [
                  { rank: 1 as const, val: win1, setVal: setWin1, prize: campaign.prizes[0] },
                  { rank: 2 as const, val: win2, setVal: setWin2, prize: campaign.prizes[1] },
                  { rank: 3 as const, val: win3, setVal: setWin3, prize: campaign.prizes[2] },
                  { rank: 4 as const, val: win4, setVal: setWin4, prize: campaign.prizes[3] },
                ];
                const normalizedList = slots.map((s) => normalizeDrawCode(s.val));

                return slots.map((slot, idx) => {
                  const preview = slot.val ? resolveWinnerForNumber(slot.val) : null;
                  const cleanCode = normalizedList[idx];
                  const isDuplicate =
                    cleanCode !== null &&
                    normalizedList.filter((c) => c === cleanCode).length > 1;

                  return (
                    <div
                      key={slot.rank}
                      className="border border-slate-200 rounded-xl p-4 bg-[#F8FAFB] space-y-3"
                    >
                      <p className="text-xs font-semibold text-[#9A7B16]">
                        {slot.rank}º Prêmio — {slot.prize?.title || `${slot.rank}º Prêmio`}
                      </p>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={3}
                        required
                        value={slot.val}
                        onChange={(e) => {
                          setDrawFeedback(null);
                          slot.setVal(e.target.value.replace(/\D/g, ''));
                        }}
                        placeholder="Ex.: 042"
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white font-mono text-lg font-bold text-center tabular-nums"
                      />

                      {preview && !preview.validCode && (
                        <p className="text-xs text-rose-700 font-medium">
                          {preview.statusLabel}
                        </p>
                      )}

                      {isDuplicate && (
                        <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 font-medium">
                          Número {cleanCode} repetido em outra premiação. Escolha um número distinto.
                        </p>
                      )}

                      {preview && preview.validCode && !preview.isPaid && (
                        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5 space-y-1">
                          <p className="font-semibold">Pagamento não confirmado</p>
                          <p>Status atual: {preview.statusLabel}</p>
                          {preview.matchedRes && (
                            <p className="text-[#0C2326]">
                              Titular da reserva: {preview.matchedRes.fullName}
                            </p>
                          )}
                        </div>
                      )}

                      {preview && preview.validCode && preview.isPaid && preview.matchedRes && (
                        <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-1.5">
                          <p className="font-semibold text-emerald-800 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Pagamento confirmado
                          </p>
                          <p className="text-[#0C2326]">
                            <span className="text-[#4A6569]">Ganhador (privado): </span>
                            <strong>{preview.matchedRes.fullName}</strong>
                          </p>
                          <p className="text-[#0C2326]">
                            <span className="text-[#4A6569]">WhatsApp: </span>
                            <a
                              href={`https://wa.me/55${preview.matchedRes.whatsappNormalized}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono font-semibold text-[#07565F] hover:underline inline-flex items-center gap-1"
                            >
                              {preview.matchedRes.whatsappDisplay}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </p>
                          <p className="text-[#4A6569] pt-1 border-t border-emerald-200/70">
                            Exibição pública / Live:{' '}
                            <strong className="text-[#0C2326]">{preview.displayName}</strong>
                          </p>
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            {drawResult?.locked && (
              <div className="border border-amber-300 bg-amber-50 rounded-xl p-4 space-y-2">
                <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  Resultado bloqueado contra alteração silenciosa
                </p>
                <p className="text-xs text-amber-800">
                  Registrado em {drawResult.drawnAt ? formatDateTimeBR(drawResult.drawnAt.toDate()) : '-'} por {drawResult.drawnByEmail}. Para registrar uma retificação auditada, informe a justificativa formal abaixo:
                </p>
                <input
                  type="text"
                  value={rectificationNote}
                  onChange={(e) => setRectificationNote(e.target.value)}
                  placeholder="Justificativa formal para retificação (mínimo 10 caracteres)"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-amber-300 bg-white text-xs"
                />
              </div>
            )}

            {drawFeedback && (
              <div
                role="alert"
                className={`rounded-xl px-4 py-3 text-xs sm:text-sm border font-medium ${
                  drawFeedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {drawFeedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={publishingDraw || !isConnected}
              className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <FileCheck2 className="w-4 h-4" />
              {publishingDraw
                ? 'Validando e registrando...'
                : drawResult?.locked
                  ? 'Registrar Retificação Auditada'
                  : 'Registrar e Divulgar Resultados'}
            </button>
          </div>

          {drawResult?.published && (
            <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-white space-y-4">
              <div>
                <h3 className="text-base font-display font-semibold text-[#0C2326]">
                  Ganhadores Registrados (Contato Privado Exclusivo da Administração)
                </h3>
                <p className="text-xs text-[#4A6569] mt-0.5">
                  Na página pública e na tela Live são exibidos apenas o número contemplado e o nome resumido. Nome completo e WhatsApp permanecem restritos a este painel.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {drawResult.winners.map((w) => {
                  const info = resolveWinnerForNumber(w.winningNumber);
                  return (
                    <div
                      key={w.rank}
                      className="border border-slate-200 rounded-xl p-4 bg-[#F8FAFB] space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#9A7B16]">{w.rank}º Prêmio</span>
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#07565F] text-white font-mono font-bold tabular-nums">
                          {w.winningNumber}
                        </span>
                      </div>
                      <p className="font-semibold text-[#0C2326]">{w.prizeTitle}</p>
                      <p className="text-[#0C2326]">
                        <span className="text-[#4A6569]">Nome completo: </span>
                        <strong>{info.matchedRes?.fullName || 'Carregando...'}</strong>
                      </p>
                      <p className="text-[#0C2326]">
                        <span className="text-[#4A6569]">WhatsApp: </span>
                        {info.matchedRes ? (
                          <a
                            href={`https://wa.me/55${info.matchedRes.whatsappNormalized}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono font-semibold text-[#07565F] hover:underline inline-flex items-center gap-1"
                          >
                            {info.matchedRes.whatsappDisplay}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          'Carregando...'
                        )}
                      </p>
                      <p className="text-[#4A6569] pt-1 border-t border-slate-200">
                        Exibido no site/Live: <strong className="text-[#0C2326]">{w.winnerDisplayName}</strong>
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </form>
        </div>
      )}

      {/* TAB 6: AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-2xl bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#07565F]" />
                <h2 className="text-base font-semibold text-[#0C2326]">
                  Auditoria da Campanha Atual ({currentCycleAuditLogs.length})
                </h2>
              </div>
              {archivedAuditLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowArchivedAudit((prev) => !prev)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37]/40 cursor-pointer"
                >
                  {showArchivedAudit
                    ? 'Ocultar histórico de rifas encerradas'
                    : `Ver histórico encerrado (${archivedAuditLogs.length})`}
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {currentCycleAuditLogs.map((log) => (
                <div key={log.id} className="px-5 py-3.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#07565F]">{log.action}</span>
                    <span className="text-[#4A6569] tabular-nums">
                      {log.createdAt ? formatDateTimeBR(log.createdAt.toDate()) : '-'}
                    </span>
                  </div>
                  <p className="text-[#0C2326]">{log.details}</p>
                  <p className="text-[#4A6569]">Responsável: {log.actorEmail}</p>
                </div>
              ))}
              {currentCycleAuditLogs.length === 0 && (
                <p className="p-6 text-center text-sm text-[#4A6569]">
                  Nenhum evento registrado na campanha atual até o momento.
                </p>
              )}
            </div>
          </div>

          {showArchivedAudit && archivedAuditLogs.length > 0 && (
            <div className="border border-slate-200 rounded-2xl bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-[#F8FAFB] flex items-center gap-2">
                <History className="w-4 h-4 text-[#4A6569]" />
                <h3 className="text-sm font-semibold text-[#0C2326]">
                  Histórico Imutável de Campanhas Encerradas
                </h3>
              </div>
              <div className="divide-y divide-slate-100">
                {archivedAuditLogs.map((log) => (
                  <div key={log.id} className="px-5 py-3.5 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#07565F]">{log.action}</span>
                      <span className="text-[#4A6569] tabular-nums">
                        {log.createdAt ? formatDateTimeBR(log.createdAt.toDate()) : '-'}
                      </span>
                    </div>
                    <p className="text-[#0C2326]">{log.details}</p>
                    <p className="text-[#4A6569]">Responsável: {log.actorEmail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <PrizeImageModal
        open={expandedPrizePreview !== null}
        imageUrl={expandedPrizePreview?.imageUrl || ''}
        title={expandedPrizePreview?.title || ''}
        subtitle={
          expandedPrizePreview ? `${expandedPrizePreview.rank}º Prêmio` : undefined
        }
        description={expandedPrizePreview?.description}
        onClose={() => setExpandedPrizePreview(null)}
      />
    </div>
  );
}
