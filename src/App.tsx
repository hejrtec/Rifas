import { useEffect, useMemo, useRef, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { WifiOff } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LiveDrawScreen } from './components/LiveDrawScreen';
import { LookupModal } from './components/LookupModal';
import { ParticipantView } from './components/ParticipantView';
import { DEFAULT_CAMPAIGN_CONFIG } from './lib/defaultCampaign';
import { auth, db, handleFirestoreError, OperationType, testConnection } from './lib/firebase';
import { resolveCampaignWithImages } from './lib/imageUtils';
import { fetchServerTimeMs, releaseExpiredReservations } from './services/raffleService';
import type {
  CampaignConfig,
  CampaignImageDoc,
  CampaignImageId,
  DrawResult,
  RaffleNumber,
} from './types/raffle';

type AppArea = 'participant' | 'admin' | 'live';

const FALLBACK_NUMBERS: RaffleNumber[] = Array.from({ length: 200 }, (_, i) => ({
  number: i + 1,
  code: String(i + 1).padStart(3, '0'),
  status: 'available',
  reservationId: null,
  reservedAt: null,
  reservedUntil: null,
}));

export default function App() {
  const [area, setArea] = useState<AppArea>(() =>
    typeof window !== 'undefined' && window.location.hash === '#admin' ? 'admin' : 'participant'
  );
  const [lookupOpen, setLookupOpen] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [redirectAuthError, setRedirectAuthError] = useState('');

  const [campaign, setCampaign] = useState<CampaignConfig>(DEFAULT_CAMPAIGN_CONFIG);
  const [cloudImages, setCloudImages] = useState<Partial<Record<CampaignImageId, CampaignImageDoc>>>({});
  const [numbers, setNumbers] = useState<RaffleNumber[]>(FALLBACK_NUMBERS);
  const [drawResult, setDrawResult] = useState<DrawResult | null>(null);

  const [isConnected, setIsConnected] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);

  const latestNumbersRef = useRef<RaffleNumber[]>(FALLBACK_NUMBERS);
  latestNumbersRef.current = numbers;

  // 1. Startup connection validation & online/offline monitoring
  useEffect(() => {
    let active = true;

    async function syncConnectionAndTime() {
      const ok = await testConnection();
      if (!active) return;
      setIsConnected(ok && navigator.onLine);
      if (ok) {
        try {
          const srv = await fetchServerTimeMs();
          if (active) setServerOffsetMs(srv - Date.now());
        } catch {
          // Keep current offset
        }
      }
    }

    syncConnectionAndTime();

    const handleOnline = () => {
      syncConnectionAndTime();
    };
    const handleOffline = () => {
      setIsConnected(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const heartbeat = setInterval(() => {
      if (!navigator.onLine) {
        setIsConnected(false);
      } else {
        syncConnectionAndTime();
      }
    }, 30000);

    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(heartbeat);
    };
  }, []);

  // 2. Auth readiness & redirect result subscription
  useEffect(() => {
    getRedirectResult(auth).catch((err) => {
      const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      if (code === 'auth/unauthorized-domain') {
        setRedirectAuthError(
          `O domínio "${host}" não está autorizado no Firebase Authentication. No Console do Firebase (projeto vernal-catfish-479910-d9), acesse Authentication → Configurações → Domínios autorizados e adicione "${host}".`
        );
      } else if (code) {
        setRedirectAuthError(`Falha na autenticação com Google (${code}).`);
      }
    });

    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (currentUser) setRedirectAuthError('');
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // 3. Real-time Firestore onSnapshot listeners (zero local persistent cache)
  useEffect(() => {
    if (!authReady) return;

    const unsubCampaign = onSnapshot(
      doc(db, 'campaigns', 'main'),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.fromCache && !navigator.onLine) {
          setIsConnected(false);
        } else if (navigator.onLine) {
          setIsConnected(true);
        }
        if (snap.exists()) {
          const data = snap.data() as CampaignConfig;
          const rawPrizes = Array.isArray(data.prizes) ? data.prizes : [];
          const normalizedPrizes: CampaignConfig['prizes'] = [
            rawPrizes[0] ?? DEFAULT_CAMPAIGN_CONFIG.prizes[0],
            rawPrizes[1] ?? DEFAULT_CAMPAIGN_CONFIG.prizes[1],
            rawPrizes[2] ?? DEFAULT_CAMPAIGN_CONFIG.prizes[2],
            rawPrizes[3] ?? DEFAULT_CAMPAIGN_CONFIG.prizes[3],
          ];
          setCampaign({
            ...data,
            prizes: normalizedPrizes,
          });
        }
      },
      (err) => {
        if (err.code === 'unavailable') {
          setIsConnected(false);
          return;
        }
        handleFirestoreError(err, OperationType.GET, 'campaigns/main');
      }
    );

    const imagesQuery = query(collection(db, 'campaignImages'), limit(10));
    const unsubImages = onSnapshot(
      imagesQuery,
      (snap) => {
        const nextMap: Partial<Record<CampaignImageId, CampaignImageDoc>> = {};
        for (const d of snap.docs) {
          const img = d.data() as CampaignImageDoc;
          if (img.imageId) {
            nextMap[img.imageId] = img;
          }
        }
        setCloudImages(nextMap);
      },
      (err) => {
        if (err.code === 'unavailable') {
          setIsConnected(false);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'campaignImages');
      }
    );

    const numbersQuery = query(
      collection(db, 'raffleNumbers'),
      orderBy('number', 'asc'),
      limit(200)
    );
    const unsubNumbers = onSnapshot(
      numbersQuery,
      { includeMetadataChanges: true },
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => d.data() as RaffleNumber);
          setNumbers(list);
        }
      },
      (err) => {
        if (err.code === 'unavailable') {
          setIsConnected(false);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'raffleNumbers');
      }
    );

    const unsubDraw = onSnapshot(
      doc(db, 'drawResults', 'main'),
      (snap) => {
        if (snap.exists()) {
          setDrawResult(snap.data() as DrawResult);
        } else {
          setDrawResult(null);
        }
      },
      (err) => {
        if (err.code === 'unavailable') {
          setIsConnected(false);
          return;
        }
        handleFirestoreError(err, OperationType.GET, 'drawResults/main');
      }
    );

    return () => {
      unsubCampaign();
      unsubImages();
      unsubNumbers();
      unsubDraw();
    };
  }, [authReady]);

  // 4. Automatic 48h expiration release (reactive + periodic sweep even with page open idle)
  useEffect(() => {
    if (!isConnected || !campaign.numbersInitialized) return;

    const checkAndRelease = () => {
      const nowMs = Date.now() + serverOffsetMs;
      const list = latestNumbersRef.current;
      const hasExpired = list.some(
        (n) => n.status === 'reserved' && n.reservedUntil != null && n.reservedUntil.toMillis() <= nowMs
      );
      if (hasExpired) {
        releaseExpiredReservations(
          list,
          nowMs,
          user?.email ? { uid: user.uid, email: user.email } : null
        );
      }
    };

    checkAndRelease();
    const timer = setInterval(checkAndRelease, 15000);
    return () => clearInterval(timer);
  }, [isConnected, campaign.numbersInitialized, numbers, serverOffsetMs, user]);

  const resolvedCampaign = useMemo(
    () => resolveCampaignWithImages(campaign, cloudImages),
    [campaign, cloudImages]
  );

  if (area === 'live') {
    return (
      <ErrorBoundary>
        <LiveDrawScreen
          campaign={resolvedCampaign}
          drawResult={drawResult}
          onExit={() => setArea(user ? 'admin' : 'participant')}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-white text-[#0C2326] flex flex-col">
        {!isConnected && (
          <div
            role="alert"
            className="bg-rose-700 text-white px-4 py-2.5 text-xs sm:text-sm font-medium text-center flex items-center justify-center gap-2"
          >
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>
              Conexão com o servidor perdida. Novas reservas e confirmações estão bloqueadas até a reconexão automática.
            </span>
          </div>
        )}

        {/* Strict 3-Zone Top Navigation Bar */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setArea('participant');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="text-lg sm:text-xl font-display font-bold tracking-tight text-[#07565F] whitespace-nowrap shrink-0"
            >
              Ilê Ìṣọ̀kan
            </a>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#4A6569]">
              <a
                href="#premios"
                onClick={() => setArea('participant')}
                className="hover:text-[#07565F] transition-colors whitespace-nowrap shrink-0"
              >
                Prêmios
              </a>
              <a
                href="#grade-numeros"
                onClick={() => setArea('participant')}
                className="hover:text-[#07565F] transition-colors whitespace-nowrap shrink-0"
              >
                Números
              </a>
              <button
                type="button"
                onClick={() => setLookupOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Consultar
              </button>
              <a
                href="#regulamento"
                onClick={() => setArea('participant')}
                className="hover:text-[#07565F] transition-colors whitespace-nowrap shrink-0"
              >
                Regulamento
              </a>
            </nav>

            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setArea((prev) => (prev === 'admin' ? 'participant' : 'admin'))}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {area === 'admin' ? 'Página Pública' : 'Área Admin'}
              </button>
            </div>
          </div>
        </header>

        <main id="top" className="flex-1">
          {area === 'participant' ? (
            <ParticipantView
              campaign={resolvedCampaign}
              numbers={numbers}
              drawResult={drawResult}
              isConnected={isConnected}
              serverOffsetMs={serverOffsetMs}
              onOpenLookup={() => setLookupOpen(true)}
              onOpenLiveScreen={() => setArea('live')}
            />
          ) : (
            <AdminPanel
              user={user}
              campaign={campaign}
              cloudImages={cloudImages}
              numbers={numbers}
              drawResult={drawResult}
              isConnected={isConnected}
              serverOffsetMs={serverOffsetMs}
              initialAuthError={redirectAuthError}
              onOpenLiveScreen={() => setArea('live')}
              onBackToPublic={() => {
                if (typeof window !== 'undefined' && window.location.hash === '#admin') {
                  window.history.replaceState(null, '', window.location.pathname + window.location.search);
                }
                setArea('participant');
              }}
            />
          )}
        </main>

        <footer className="border-t border-slate-200 bg-[#F8FAFB]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#4A6569]">
            <p>{resolvedCampaign.title} · Todos os direitos reservados</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setLookupOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0C2326] font-semibold hover:bg-[#C29E2B] cursor-pointer"
              >
                Consultar meus números
              </button>
              <button
                type="button"
                onClick={() => setArea('admin')}
                className="px-3 py-1.5 rounded-lg bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] font-semibold hover:bg-[#D4AF37]/40 cursor-pointer"
              >
                Painel administrativo
              </button>
            </div>
          </div>
        </footer>

        <LookupModal
          open={lookupOpen}
          onClose={() => setLookupOpen(false)}
          campaign={resolvedCampaign}
          isConnected={isConnected}
          serverOffsetMs={serverOffsetMs}
        />
      </div>
    </ErrorBoundary>
  );
}
