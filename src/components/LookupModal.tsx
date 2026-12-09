import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Search,
  ShieldCheck,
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
  lookupParticipantReservations,
} from '../services/raffleService';
import type {
  CampaignConfig,
  LookupReservationEntry,
  ParticipantLookup,
} from '../types/raffle';
import { PixQrCard } from './PixQrCard';

interface LookupModalProps {
  open: boolean;
  onClose: () => void;
  campaign: CampaignConfig;
  isConnected: boolean;
  serverOffsetMs: number;
}

const STATUS_LABELS: Record<
  LookupReservationEntry['status'],
  { label: string; paymentLabel: string; style: string }
> = {
  reserved: {
    label: 'Reserva ativa (aguardando pagamento)',
    paymentLabel: 'Pendente',
    style: 'text-[#7C620F] bg-[#D4AF37]/15 border-[#D4AF37]/40',
  },
  pending_review: {
    label: 'Pagamento informado · Em análise',
    paymentLabel: 'Conferência manual pelo extrato bancário',
    style: 'text-[#07565F] bg-[#16B8BA]/15 border-[#16B8BA]/40',
  },
  paid: {
    label: 'Participação confirmada',
    paymentLabel: 'Confirmado',
    style: 'text-emerald-800 bg-emerald-50 border-emerald-200',
  },
  cancelled: {
    label: 'Reserva cancelada',
    paymentLabel: 'Cancelado',
    style: 'text-slate-600 bg-slate-100 border-slate-200',
  },
  expired: {
    label: 'Reserva expirada após 48h',
    paymentLabel: 'Expirado (números liberados)',
    style: 'text-rose-700 bg-rose-50 border-rose-200',
  },
};

export function LookupModal({
  open,
  onClose,
  campaign,
  isConnected,
  serverOffsetMs,
}: LookupModalProps) {
  const [fullName, setFullName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ParticipantLookup | null>(null);
  const [verifiedProofHash, setVerifiedProofHash] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  const [payingResId, setPayingResId] = useState<string | null>(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentFeedback, setPaymentFeedback] = useState('');

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [open, serverOffsetMs]);

  if (!open) return null;

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!isConnected) {
      setError('Conexão com o servidor perdida. Aguarde a reconexão para consultar.');
      return;
    }
    setError('');
    setPaymentFeedback('');
    setLoading(true);
    try {
      const { lookup, accessCodeHash } = await lookupParticipantReservations({
        fullName,
        whatsapp,
        accessCode,
      });
      setResult(lookup);
      setVerifiedProofHash(accessCodeHash);
    } catch (err) {
      setResult(null);
      setVerifiedProofHash('');
      setError(extractFriendlyFirestoreError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmPaymentDeclaration = async (entry: LookupReservationEntry) => {
    if (!result || !verifiedProofHash || !isConnected) return;
    setError('');
    setPaymentFeedback('');
    setPaymentSubmitting(true);
    try {
      await declarePaymentAtomic({
        reservationId: entry.reservationId,
        lookupHash: result.lookupHash,
        accessCodeHash: verifiedProofHash,
        numbers: entry.numbers,
      });
      setPayingResId(null);
      setPaymentFeedback(
        'Pagamento informado com sucesso! Seus números permanecem bloqueados até a conferência do extrato bancário pela administração.'
      );
      const refreshed = await lookupParticipantReservations({
        fullName,
        whatsapp,
        accessCode,
      });
      setResult(refreshed.lookup);
    } catch (err) {
      setError(extractFriendlyFirestoreError(err));
    } finally {
      setPaymentSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lookup-title"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200">
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
          <div>
            <h2 id="lookup-title" className="text-xl font-semibold text-[#0C2326]">
              Consultar meus números
            </h2>
            <p className="text-xs text-[#4A6569] mt-0.5">
              Verificação individual protegida por código de acesso
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#D4AF37] text-[#0C2326] hover:bg-[#C29E2B] flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Fechar consulta"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-6">
          <div className="flex items-start gap-3 text-xs text-[#07565F] bg-[#16B8BA]/10 border border-[#16B8BA]/25 rounded-xl p-3.5 leading-relaxed">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#07565F]" />
            <span>
              Para proteger seus dados pessoais, informe seu nome completo, WhatsApp e o código de acesso individual gerado no momento da reserva.
            </span>
          </div>

          <form onSubmit={handleSearch} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                  Nome completo
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ex.: Maria Clara Santos"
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
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-[#0C2326] font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#0C2326] mb-1.5">
                Código de acesso individual
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
                  placeholder="Ex.: ABCD-1234"
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono uppercase tracking-wider text-[#0C2326] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                />
              </div>
            </div>

            {error && (
              <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
                {error}
              </div>
            )}

            {paymentFeedback && (
              <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{paymentFeedback}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !isConnected}
              className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Search className="w-4 h-4" />
              {loading ? 'Consultando no servidor...' : 'Consultar meus números'}
            </button>
          </form>

          {result && (
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs text-[#4A6569]">Participante verificado</p>
                  <h3 className="text-base font-semibold text-[#0C2326]">
                    {result.participantLabel}
                  </h3>
                </div>
                <span className="text-xs font-medium text-[#4A6569]">
                  {result.reservations.length}{' '}
                  {result.reservations.length === 1 ? 'participação encontrada' : 'participações encontradas'}
                </span>
              </div>

              <div className="space-y-4">
                {result.reservations.map((entry) => {
                  const statusMeta = STATUS_LABELS[entry.status];
                  const untilMs = new Date(entry.reservedUntilIso).getTime();
                  const remainingMs = untilMs - nowMs;
                  const isPayingThis = payingResId === entry.reservationId;

                  return (
                    <div
                      key={entry.reservationId}
                      className="border border-slate-200 rounded-2xl p-4 space-y-3 bg-white"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-xs font-medium px-2.5 py-1 rounded-lg border ${statusMeta.style}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="text-sm font-mono font-semibold text-[#0C2326] tabular-nums">
                          {formatBRL(entry.totalAmount)}
                        </span>
                      </div>

                      <div>
                        <p className="text-xs text-[#4A6569] mb-1.5">Números vinculados</p>
                        <div className="flex flex-wrap gap-1.5">
                          {entry.numbers.map((num) => (
                            <span
                              key={num}
                              className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-[#07565F] text-white text-xs font-mono font-semibold tabular-nums"
                            >
                              {num}
                            </span>
                          ))}
                        </div>
                      </div>

                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs pt-1 border-t border-slate-100">
                        <div>
                          <dt className="text-[#4A6569]">Status do pagamento</dt>
                          <dd className="font-medium text-[#0C2326]">{statusMeta.paymentLabel}</dd>
                        </div>
                        <div>
                          <dt className="text-[#4A6569]">Data da reserva</dt>
                          <dd className="font-medium text-[#0C2326] tabular-nums">
                            {formatDateTimeBR(entry.reservedAtIso)}
                          </dd>
                        </div>
                        {entry.status === 'reserved' && (
                          <div>
                            <dt className="text-[#4A6569]">Prazo restante (48h)</dt>
                            <dd className="font-mono font-semibold text-[#9A7B16] tabular-nums inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {formatCountdown(remainingMs)}
                            </dd>
                          </div>
                        )}
                        {entry.paymentDeclaredAtIso && (
                          <div>
                            <dt className="text-[#4A6569]">Pagamento informado em</dt>
                            <dd className="font-medium text-[#0C2326] tabular-nums">
                              {formatDateTimeBR(entry.paymentDeclaredAtIso)}
                            </dd>
                          </div>
                        )}
                        {entry.confirmedAtIso && (
                          <div>
                            <dt className="text-[#4A6569]">Confirmação do pagamento</dt>
                            <dd className="font-medium text-emerald-700 tabular-nums">
                              {formatDateTimeBR(entry.confirmedAtIso)}
                            </dd>
                          </div>
                        )}
                      </dl>

                      {entry.status === 'reserved' && remainingMs > 0 && (
                        <div className="pt-2 border-t border-slate-100 space-y-3">
                          {!isPayingThis ? (
                            <button
                              type="button"
                              onClick={() => setPayingResId(entry.reservationId)}
                              className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors cursor-pointer"
                            >
                              Já realizei o pagamento
                            </button>
                          ) : (
                            <div className="space-y-3">
                              <PixQrCard
                                pixKey={campaign.pixKey}
                                pixKeyType={campaign.pixKeyType}
                                merchantName={campaign.pixMerchantName}
                                merchantCity={campaign.pixMerchantCity}
                                amount={entry.totalAmount}
                                txid={entry.reservationId}
                                demoMode={campaign.demoMode}
                              />

                              <p className="text-xs text-[#4A6569]">
                                Ao confirmar abaixo, seus números ficarão protegidos contra expiração enquanto a administração confere o extrato bancário.
                              </p>

                              <div className="flex flex-col sm:flex-row gap-2">
                                <button
                                  type="button"
                                  disabled={paymentSubmitting || !isConnected}
                                  onClick={() => handleConfirmPaymentDeclaration(entry)}
                                  className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-sm font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                  {paymentSubmitting ? 'Registrando...' : 'Confirmar que já paguei'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPayingResId(null)}
                                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#D4AF37]/25 border border-[#D4AF37] text-sm font-medium text-[#0C2326] hover:bg-[#D4AF37]/40 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
