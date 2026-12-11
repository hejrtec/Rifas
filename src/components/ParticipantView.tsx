import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Award,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Instagram,
  Maximize2,
  Search,
  ShieldAlert,
  Ticket,
  X,
} from 'lucide-react';
import {
  extractFriendlyFirestoreError,
  formatBRL,
  formatCountdown,
  formatDateTimeBR,
  formatWhatsappInput,
} from '../lib/formatters';
import {
  declarePaymentAtomic,
  reserveNumbersAtomic,
  type ReserveNumbersResult,
} from '../services/raffleService';
import type {
  CampaignConfig,
  DrawResult,
  NumberStatus,
  PrizeItem,
  RaffleNumber,
} from '../types/raffle';
import { PixQrCard } from './PixQrCard';
import { PrizeImageModal } from './PrizeImageModal';

interface ParticipantViewProps {
  campaign: CampaignConfig;
  numbers: RaffleNumber[];
  drawResult: DrawResult | null;
  isConnected: boolean;
  serverOffsetMs: number;
  onOpenLookup: () => void;
  onOpenLiveScreen: () => void;
}

type GridFilter = 'all' | 'available' | 'reserved' | 'paid';

export function ParticipantView({
  campaign,
  numbers,
  drawResult,
  isConnected,
  serverOffsetMs,
  onOpenLookup,
  onOpenLiveScreen,
}: ParticipantViewProps) {
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [filter, setFilter] = useState<GridFilter>('all');
  const [numberQuery, setNumberQuery] = useState('');
  const [gridNotice, setGridNotice] = useState('');

  // Checkout Modal State
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [existingAccessCode, setExistingAccessCode] = useState('');
  const [showExistingCodeField, setShowExistingCodeField] = useState(false);
  const [submittingReservation, setSubmittingReservation] = useState(false);
  const [reservationError, setReservationError] = useState('');
  const [activeReservation, setActiveReservation] = useState<ReserveNumbersResult | null>(null);
  const [copiedAccessCode, setCopiedAccessCode] = useState(false);

  // Payment Declaration inside Checkout (manual bank check, no attachment)
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentDeclaredDone, setPaymentDeclaredDone] = useState(false);
  const [paymentError, setPaymentError] = useState('');

  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [expandedPrize, setExpandedPrize] = useState<PrizeItem | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  useEffect(() => {
    if (!campaign.numbersInitialized) return;
    const map = new Map(numbers.map((n) => [n.code, n]));
    setSelectedCodes((prev) =>
      prev.filter((code) => {
        const item = map.get(code);
        if (!item) return false;
        const expired =
          item.status === 'reserved' &&
          item.reservedUntil != null &&
          item.reservedUntil.toMillis() <= nowMs;
        return item.status === 'available' || expired;
      })
    );
  }, [numbers, nowMs, campaign.numbersInitialized]);

  const effectiveNumbers = useMemo(() => {
    return numbers.map((n) => {
      const isExpired =
        n.status === 'reserved' &&
        n.reservedUntil != null &&
        n.reservedUntil.toMillis() <= nowMs;
      const effectiveStatus: NumberStatus = isExpired ? 'available' : n.status;
      return { ...n, effectiveStatus };
    });
  }, [numbers, nowMs]);

  const stats = useMemo(() => {
    let available = 0;
    let reserved = 0;
    let paid = 0;
    for (const n of effectiveNumbers) {
      if (n.effectiveStatus === 'available') available++;
      else if (n.effectiveStatus === 'paid') paid++;
      else reserved++;
    }
    return { available, reserved, paid };
  }, [effectiveNumbers]);

  const filteredNumbers = useMemo(() => {
    const cleanQ = numberQuery.replace(/\D/g, '');
    return effectiveNumbers.filter((n) => {
      if (cleanQ && !n.code.includes(cleanQ)) return false;
      if (filter === 'available') return n.effectiveStatus === 'available';
      if (filter === 'reserved') {
        return n.effectiveStatus === 'reserved' || n.effectiveStatus === 'pending_review';
      }
      if (filter === 'paid') return n.effectiveStatus === 'paid';
      return true;
    });
  }, [effectiveNumbers, filter, numberQuery]);

  const toggleNumber = (code: string, status: NumberStatus) => {
    if (campaign.campaignClosed) {
      setGridNotice('As participações desta campanha foram encerradas pela administração.');
      return;
    }
    if (!campaign.numbersInitialized) {
      setGridNotice(
        'A grade oficial ainda aguarda a inicialização pelo administrador no Painel Administrativo ("Inicializar 200 Números na Nuvem").'
      );
      return;
    }
    if (status !== 'available') return;

    setSelectedCodes((prev) => {
      if (prev.includes(code)) {
        setGridNotice('');
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= 10) {
        setGridNotice(
          'Limite de 10 números por reserva atingido. Clique em "Reservar Números" para confirmar os números escolhidos.'
        );
        return prev;
      }
      setGridNotice('');
      return [...prev, code].sort();
    });
  };

  const totalAmount = Number((selectedCodes.length * campaign.ticketPrice).toFixed(2));

  const openCheckout = () => {
    if (selectedCodes.length === 0) return;
    setReservationError('');
    setPaymentError('');
    setActiveReservation(null);
    setPaymentDeclaredDone(false);
    setShowExistingCodeField(false);
    setExistingAccessCode('');
    setCheckoutOpen(true);
  };

  const handleReserveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isConnected) {
      setReservationError('Conexão perdida. Aguarde a reconexão com o servidor.');
      return;
    }
    setReservationError('');
    setSubmittingReservation(true);
    try {
      const res = await reserveNumbersAtomic({
        fullName,
        whatsapp,
        numbers: selectedCodes,
        existingAccessCode: showExistingCodeField ? existingAccessCode : undefined,
      });
      setActiveReservation(res);
      setSelectedCodes([]);
    } catch (err) {
      setReservationError(extractFriendlyFirestoreError(err));
    } finally {
      setSubmittingReservation(false);
    }
  };

  const handleDeclarePayment = async () => {
    if (!activeReservation || !isConnected) return;
    setPaymentError('');
    setSubmittingPayment(true);
    try {
      await declarePaymentAtomic({
        reservationId: activeReservation.reservationId,
        lookupHash: activeReservation.lookupHash,
        accessCodeHash: activeReservation.accessCodeHash,
        numbers: activeReservation.numbers,
      });
      setPaymentDeclaredDone(true);
    } catch (err) {
      setPaymentError(extractFriendlyFirestoreError(err));
    } finally {
      setSubmittingPayment(false);
    }
  };

  const copyAccessCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedAccessCode(true);
      setTimeout(() => setCopiedAccessCode(false), 2000);
    } catch {
      // Ignore
    }
  };

  const activeRemainingMs = activeReservation
    ? new Date(activeReservation.reservedUntilIso).getTime() - nowMs
    : 0;

  return (
    <div className="pb-24 sm:pb-12">
      {campaign.demoMode && (
        <div className="bg-[#D4AF37]/15 border-b border-[#D4AF37]/35">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm text-[#6B540D] font-medium text-center">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              Ambiente em modo demonstração: dados ilustrativos e pagamentos reais desativados até a regularização da campanha.
            </span>
          </div>
        </div>
      )}

      {/* Hero Section */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 sm:pt-12 pb-10 border-b border-slate-200/80">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="flex items-center gap-4">
              {campaign.logoUrl ? (
                <img
                  src={campaign.logoUrl}
                  alt="Logomarca Ilê Ìṣọ̀kan"
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border border-slate-200 bg-white p-1 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#07565F] text-white flex items-center justify-center font-display text-2xl font-bold shrink-0">
                  IÌ
                </div>
              )}
              <div>
                <p className="text-xs font-semibold tracking-wider uppercase text-[#07565F]">
                  Ação Beneficente · 200 Números
                </p>
                <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-display font-semibold text-[#0C2326] leading-tight text-balance">
                  {campaign.title}
                </h1>
              </div>
            </div>

            {campaign.purpose && (
              <p className="text-sm font-medium text-[#07565F] bg-[#16B8BA]/10 border border-[#16B8BA]/25 rounded-xl px-3.5 py-2 max-w-2xl">
                Finalidade: {campaign.purpose}
              </p>
            )}

            {campaign.subtitle && (
              <p className="text-base text-[#4A6569] leading-relaxed max-w-2xl">
                {campaign.subtitle}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[#0C2326] pt-1">
              <div className="flex items-center gap-2">
                <Ticket className="w-4 h-4 text-[#16B8BA]" />
                <span>
                  Valor do número:{' '}
                  <strong className="font-mono tabular-nums text-[#07565F]">
                    {formatBRL(campaign.ticketPrice)}
                  </strong>
                </span>
              </div>
              <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
                ·
              </span>
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#16B8BA]" />
                <span>
                  Apuração:{' '}
                  <strong className="tabular-nums">
                    {formatDateTimeBR(campaign.drawDateTimeIso)}
                  </strong>
                </span>
              </div>
              {campaign.instagramUrl && (
                <>
                  <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
                    ·
                  </span>
                  <a
                    href={campaign.instagramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#07565F] font-medium hover:text-[#16B8BA] transition-colors"
                  >
                    <Instagram className="w-4 h-4" />
                    <span>{campaign.instagramHandle || '@ileisokan'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <a
                href="#grade-numeros"
                className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                Escolher meus números
              </a>
              <button
                type="button"
                onClick={onOpenLookup}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#D4AF37]/40 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Search className="w-4 h-4" />
                Consultar meus números
              </button>
              {drawResult?.published && (
                <button
                  type="button"
                  onClick={onOpenLiveScreen}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Award className="w-4 h-4" />
                  Ver resultado da apuração
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="border border-slate-200 rounded-2xl p-5 sm:p-6 bg-[#F8FAFB] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-display font-semibold text-[#0C2326]">
                  Situação da Grade
                </h2>
                <span className="text-xs font-medium text-[#4A6569] tabular-nums">
                  {campaign.campaignClosed ? 'Participações encerradas' : 'Campanha aberta'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <p className="text-2xl font-mono font-bold text-[#16B8BA] tabular-nums">
                    {stats.available}
                  </p>
                  <p className="text-xs text-[#4A6569] mt-0.5">Disponíveis</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <p className="text-2xl font-mono font-bold text-[#9A7B16] tabular-nums">
                    {stats.reserved}
                  </p>
                  <p className="text-xs text-[#4A6569] mt-0.5">Reservados</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <p className="text-2xl font-mono font-bold text-slate-600 tabular-nums">
                    {stats.paid}
                  </p>
                  <p className="text-xs text-[#4A6569] mt-0.5">Confirmados</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                  <div
                    className="h-full bg-slate-500 transition-all"
                    style={{ width: `${(stats.paid / 200) * 100}%` }}
                  />
                  <div
                    className="h-full bg-[#D4AF37] transition-all"
                    style={{ width: `${(stats.reserved / 200) * 100}%` }}
                  />
                </div>
                <p className="text-xs text-[#4A6569] leading-relaxed">
                  Reservas têm validade de <strong className="text-[#0C2326]">48 horas</strong> pelo horário oficial do servidor (máximo de 10 números por reserva).
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Published Draw Results Banner */}
      {drawResult?.published && (
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10">
          <div className="border border-[#D4AF37]/60 bg-[#D4AF37]/10 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#7C620F]">
                  Resultado Oficial Registrado
                </p>
                <h2 className="text-2xl font-display font-semibold text-[#0C2326]">
                  Números Contemplados na Apuração
                </h2>
              </div>
              <button
                type="button"
                onClick={onOpenLiveScreen}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors cursor-pointer"
              >
                Abrir tela de apresentação (Live)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {drawResult.winners.map((w) => (
                <div
                  key={w.rank}
                  className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#9A7B16]">{w.rank}º Prêmio</p>
                    <p className="text-sm font-semibold text-[#0C2326] truncate">{w.prizeTitle}</p>
                    <p className="text-xs text-[#4A6569] mt-0.5">{w.winnerDisplayName}</p>
                  </div>
                  <div className="px-3.5 py-2 rounded-xl bg-[#07565F] text-white font-mono text-xl font-bold tabular-nums shrink-0">
                    {w.winningNumber}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 4 Prizes Showcase */}
      <section id="premios" className="max-w-6xl mx-auto px-4 sm:px-6 py-12 border-b border-slate-200/80">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#07565F]">
              Premiação
            </p>
            <h2 className="text-2xl sm:text-3xl font-display font-semibold text-[#0C2326]">
              Os Quatro Prêmios da Campanha
            </h2>
          </div>
          <p className="text-sm text-[#4A6569]">
            Quatro chances de contemplação com o mesmo número escolhido.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
          {campaign.prizes.map((prize) => (
            <article
              key={prize.rank}
              className="border border-slate-200 rounded-2xl overflow-hidden bg-white flex flex-col h-full"
            >
              <div className="aspect-[4/5] w-full bg-white border-b border-slate-100 overflow-hidden relative shrink-0">
                {prize.imageUrl ? (
                  <button
                    type="button"
                    onClick={() => setExpandedPrize(prize)}
                    aria-label={`Ampliar imagem do ${prize.rank}º prêmio`}
                    className="w-full h-full flex items-center justify-center bg-white p-2 cursor-zoom-in group focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D4AF37]"
                  >
                    <img
                      src={prize.imageUrl}
                      alt={prize.title || `${prize.rank}º Prêmio`}
                      className="w-full h-full object-contain object-center transition-transform duration-200 group-hover:scale-[1.02]"
                      referrerPolicy="no-referrer"
                    />
                    <span className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded-lg bg-white/95 border border-slate-200 text-[#0C2326] text-[11px] font-medium inline-flex items-center gap-1 shadow-xs pointer-events-none">
                      <Maximize2 className="w-3 h-3 text-[#07565F]" />
                      Ampliar
                    </span>
                  </button>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-[#07565F] bg-[#F8FAFB] p-4 text-center">
                    <Award className="w-8 h-8 mb-2" />
                    <span className="text-xs font-medium">{prize.rank}º Prêmio</span>
                  </div>
                )}
              </div>
              <div className="p-5 space-y-2 flex-1 flex flex-col">
                <span className="text-xs font-semibold text-[#9A7B16] uppercase tracking-wider">
                  {prize.rank}º Prêmio
                </span>
                {prize.title && (
                  <h3 className="text-lg font-display font-semibold text-[#0C2326]">
                    {prize.title}
                  </h3>
                )}
                {prize.description && (
                  <p className="text-sm text-[#4A6569] leading-relaxed">{prize.description}</p>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Interactive 200-Number Grid */}
      <section id="grade-numeros" className="max-w-6xl mx-auto px-4 sm:px-6 py-12 border-b border-slate-200/80">
        <div className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#07565F]">
                Escolha de 001 a 200
              </p>
              <h2 className="text-2xl sm:text-3xl font-display font-semibold text-[#0C2326]">
                Grade Interativa de Números
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#0C2326]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#16B8BA] inline-block" />
                Disponível
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#07565F] inline-block" />
                Selecionado
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#D4AF37] inline-block" />
                Reservado
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-slate-300 inline-block" />
                Pagamento confirmado
              </span>
            </div>
          </div>

          {!campaign.numbersInitialized && (
            <div className="border border-[#D4AF37]/50 bg-[#D4AF37]/10 rounded-2xl p-5 text-sm text-[#6B540D]">
              A grade oficial na nuvem ainda aguarda a inicialização pelo administrador no Painel Administrativo.
            </div>
          )}

          {campaign.campaignClosed && (
            <div className="border border-slate-300 bg-slate-100 rounded-2xl p-5 text-sm text-[#0C2326] font-medium">
              As participações desta campanha foram encerradas pela administração. Você ainda pode consultar seus números adquiridos.
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#D4AF37]/15 rounded-xl">
              {(
                [
                  { id: 'all', label: 'Todos (200)' },
                  { id: 'available', label: `Disponíveis (${stats.available})` },
                  { id: 'reserved', label: `Reservados (${stats.reserved})` },
                  { id: 'paid', label: `Pagos (${stats.paid})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    filter === tab.id
                      ? 'bg-[#D4AF37] text-[#0C2326] shadow-xs'
                      : 'text-[#0C2326]/75 hover:bg-[#D4AF37]/30'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-56">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={numberQuery}
                onChange={(e) => setNumberQuery(e.target.value.replace(/\D/g, ''))}
                placeholder="Buscar número (ex: 042)"
                className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm font-mono text-[#0C2326] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
              />
            </div>
          </div>

          {gridNotice && (
            <div
              role="status"
              className="border border-[#D4AF37] bg-[#D4AF37]/15 text-[#0C2326] rounded-xl px-4 py-3 text-xs sm:text-sm font-medium flex items-center justify-between gap-3"
            >
              <span>{gridNotice}</span>
              <button
                type="button"
                onClick={() => setGridNotice('')}
                className="px-2.5 py-1 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold shrink-0 cursor-pointer"
              >
                Ok
              </button>
            </div>
          )}

          {/* 200-Number Grid */}
          <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2 sm:gap-2.5">
            {filteredNumbers.map((item) => {
              const isSelected = selectedCodes.includes(item.code);
              const status = item.effectiveStatus;

              let cellStyle =
                'bg-[#16B8BA] text-white hover:bg-[#129A9C] cursor-pointer active:scale-[0.97]';
              let statusText = 'Disponível';

              if (isSelected) {
                cellStyle =
                  'bg-[#07565F] text-white ring-2 ring-[#D4AF37] ring-offset-1 cursor-pointer active:scale-[0.97]';
                statusText = 'Selecionado';
              } else if (status === 'reserved' || status === 'pending_review') {
                cellStyle = 'bg-[#D4AF37] text-[#0C2326] cursor-not-allowed opacity-95';
                statusText =
                  status === 'pending_review' ? 'Pagamento em análise' : 'Reservado (48h)';
              } else if (status === 'paid') {
                cellStyle = 'bg-slate-300 text-slate-700 cursor-not-allowed';
                statusText = 'Pagamento confirmado';
              }

              return (
                <button
                  key={item.code}
                  type="button"
                  disabled={status !== 'available' && !isSelected}
                  onClick={() => toggleNumber(item.code, status)}
                  title={`Número ${item.code} — ${statusText}`}
                  aria-label={`Número ${item.code}, ${statusText}`}
                  aria-pressed={isSelected}
                  className={`min-h-[46px] rounded-xl font-mono text-sm font-semibold tabular-nums transition-all flex items-center justify-center relative select-none ${cellStyle}`}
                >
                  {item.code}
                  {isSelected && (
                    <span
                      className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#D4AF37]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {filteredNumbers.length === 0 && (
            <p className="text-center text-sm text-[#4A6569] py-8">
              Nenhum número encontrado para esse filtro.
            </p>
          )}
        </div>
      </section>

      {/* Regulation & Campaign Info */}
      <section id="regulamento" className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="flex items-center gap-2.5">
          <FileText className="w-5 h-5 text-[#07565F]" />
          <h2 className="text-2xl font-display font-semibold text-[#0C2326]">
            Regulamento e Informações da Campanha
          </h2>
        </div>

        <div className="border border-slate-200 rounded-2xl p-5 sm:p-7 bg-[#F8FAFB] space-y-4">
          <div className="text-sm text-[#0C2326] leading-relaxed whitespace-pre-line">
            {campaign.regulationText}
          </div>
          {campaign.drawMethodText && (
            <div className="pt-4 border-t border-slate-200 text-xs text-[#4A6569]">
              <strong className="text-[#07565F]">Critério de apuração:</strong>{' '}
              {campaign.drawMethodText}
            </div>
          )}
        </div>
      </section>

      {/* Compact Sticky Selection Bar */}
      {selectedCodes.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-xl">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-[#4A6569] truncate">
                {selectedCodes.length}{' '}
                {selectedCodes.length === 1 ? 'número selecionado' : 'números selecionados'}:{' '}
                <span className="font-mono font-semibold text-[#07565F]">
                  {selectedCodes.join(', ')}
                </span>
              </p>
              <p className="text-base font-mono font-bold text-[#0C2326] tabular-nums">
                Total: {formatBRL(totalAmount)}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedCodes([])}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-xs font-semibold text-[#0C2326] hover:bg-[#D4AF37]/40 cursor-pointer"
              >
                Limpar
              </button>
              <button
                type="button"
                disabled={!isConnected}
                onClick={openCheckout}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                Reservar Números
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Checkout & 48h Reservation Modal */}
      {checkoutOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-title"
        >
          <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200">
            <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <h2 id="checkout-title" className="text-xl font-semibold text-[#0C2326]">
                  {activeReservation ? 'Reserva Confirmada' : 'Finalizar Reserva'}
                </h2>
                <p className="text-xs text-[#4A6569] mt-0.5">
                  {activeReservation
                    ? 'Efetue o Pix e informe o pagamento dentro de 48 horas'
                    : 'Preencha somente seu nome completo e WhatsApp'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#D4AF37] text-[#0C2326] hover:bg-[#C29E2B] flex items-center justify-center cursor-pointer"
                aria-label="Fechar janela"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              {!activeReservation ? (
                <form onSubmit={handleReserveSubmit} className="space-y-4">
                  <div className="border border-slate-200 rounded-2xl p-4 bg-[#F8FAFB] space-y-2">
                    <div className="flex items-center justify-between text-xs text-[#4A6569]">
                      <span>Números selecionados ({selectedCodes.length})</span>
                      <span className="font-mono font-bold text-base text-[#07565F] tabular-nums">
                        {formatBRL(totalAmount)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCodes.map((code) => (
                        <span
                          key={code}
                          className="px-2.5 py-1 rounded-lg bg-[#07565F] text-white text-xs font-mono font-semibold tabular-nums"
                        >
                          {code}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                      Nome completo
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Nome e sobrenome"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-[#0C2326] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                      WhatsApp com DDD
                    </label>
                    <input
                      type="tel"
                      required
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(formatWhatsappInput(e.target.value))}
                      placeholder="(71) 99999-9999"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-[#0C2326] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs text-[#4A6569]">
                      Um código de acesso individual será gerado automaticamente ao confirmar sua reserva.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowExistingCodeField((v) => {
                          if (v) setExistingAccessCode('');
                          return !v;
                        });
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#D4AF37]/20 text-xs font-semibold text-[#0C2326] hover:bg-[#D4AF37]/35 cursor-pointer"
                    >
                      {showExistingCodeField
                        ? 'Gerar novo código individual automaticamente'
                        : 'Já possui um código de acesso anterior? (opcional)'}
                    </button>
                    {showExistingCodeField && (
                      <input
                        type="text"
                        value={existingAccessCode}
                        onChange={(e) => setExistingAccessCode(e.target.value.toUpperCase())}
                        placeholder="Informe seu código (ex.: ABCD-1234) para agrupar seus números"
                        className="mt-2 w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-mono uppercase text-[#0C2326] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                      />
                    )}
                  </div>

                  {reservationError && (
                    <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
                      {reservationError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submittingReservation || !isConnected || selectedCodes.length === 0}
                    className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {submittingReservation
                      ? 'Confirmando reserva no servidor...'
                      : `Confirmar Reserva (${formatBRL(totalAmount)})`}
                  </button>
                </form>
              ) : (
                <div className="space-y-5">
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2">
                    <div className="flex items-center gap-2 text-emerald-800 font-semibold text-sm">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Números reservados por 48 horas:{' '}
                        <span className="font-mono">{activeReservation.numbers.join(', ')}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-[#7C620F] font-medium">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Prazo restante:{' '}
                        <strong className="font-mono tabular-nums">
                          {formatCountdown(activeRemainingMs)}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="border border-[#D4AF37]/50 bg-[#D4AF37]/10 rounded-2xl p-4 space-y-2">
                    <p className="text-xs font-semibold text-[#7C620F]">
                      Seu código de acesso individual (guarde para consultar seus números):
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-lg font-mono font-bold tracking-widest text-[#0C2326] bg-white border border-[#D4AF37]/40 rounded-xl px-4 py-2.5 text-center">
                        {activeReservation.accessCode}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyAccessCode(activeReservation.accessCode)}
                        className="min-h-[46px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedAccessCode ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        {copiedAccessCode ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>

                  <PixQrCard
                    pixKey={campaign.pixKey}
                    pixKeyType={campaign.pixKeyType}
                    merchantName={campaign.pixMerchantName}
                    merchantCity={campaign.pixMerchantCity}
                    amount={activeReservation.totalAmount}
                    txid={activeReservation.reservationId}
                    demoMode={campaign.demoMode}
                  />

                  {paymentError && (
                    <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                      {paymentError}
                    </div>
                  )}

                  {paymentDeclaredDone ? (
                    <div className="bg-[#16B8BA]/15 border border-[#16B8BA]/40 rounded-2xl p-4 text-sm text-[#07565F] space-y-1">
                      <p className="font-semibold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" />
                        Pagamento informado — Em análise administrativa
                      </p>
                      <p className="text-xs text-[#0C2326]">
                        Seus números permanecerão bloqueados e não serão liberados após 48h enquanto a administração confere o extrato bancário do C6 Bank.
                      </p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleDeclarePayment}
                      disabled={submittingPayment || !isConnected}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {submittingPayment ? 'Registrando pagamento...' : 'Já realizei o pagamento'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <PrizeImageModal
        open={expandedPrize !== null}
        imageUrl={expandedPrize?.imageUrl || ''}
        title={
          expandedPrize?.title || (expandedPrize ? `${expandedPrize.rank}º Prêmio` : '')
        }
        subtitle={expandedPrize ? `${expandedPrize.rank}º Prêmio` : undefined}
        description={expandedPrize?.description}
        onClose={() => setExpandedPrize(null)}
      />
    </div>
  );
}
