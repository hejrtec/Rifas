import { useState } from 'react';
import { motion } from 'motion/react';
import { Award, Eye, EyeOff, Lock, ShieldCheck, X } from 'lucide-react';
import { formatDateTimeBR } from '../lib/formatters';
import type { CampaignConfig, DrawResult } from '../types/raffle';

interface LiveDrawScreenProps {
  campaign: CampaignConfig;
  drawResult: DrawResult | null;
  onExit: () => void;
}

export function LiveDrawScreen({ campaign, drawResult, onExit }: LiveDrawScreenProps) {
  const [revealedRanks, setRevealedRanks] = useState<number[]>([]);

  const toggleReveal = (rank: number) => {
    setRevealedRanks((prev) => (prev.includes(rank) ? prev : [...prev, rank]));
  };

  const revealAll = () => {
    setRevealedRanks([4, 3, 2, 1]);
  };

  const hideAll = () => {
    setRevealedRanks([]);
  };

  const orderedPrizes = [...campaign.prizes].sort((a, b) => b.rank - a.rank);

  return (
    <div className="min-h-screen bg-[#07565F] text-white flex flex-col justify-between p-4 sm:p-8">
      <header className="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-white/15">
        <div className="flex items-center gap-3.5">
          {campaign.logoUrl && (
            <img
              src={campaign.logoUrl}
              alt="Logomarca Ilê Ìṣọ̀kan"
              className="w-12 h-12 rounded-xl object-cover bg-white p-1"
              referrerPolicy="no-referrer"
            />
          )}
          <div>
            <p className="text-xs tracking-wider uppercase text-[#16B8BA] font-semibold">
              Apuração Oficial ao Vivo
            </p>
            <h1 className="text-xl sm:text-2xl font-display font-semibold text-white">
              {campaign.title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {drawResult && (
            <>
              <button
                type="button"
                onClick={revealAll}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#c5a02f] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-4 h-4" />
                Revelar todos
              </button>
              <button
                type="button"
                onClick={hideAll}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#D4AF37]/85 text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <EyeOff className="w-4 h-4" />
                Ocultar
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onExit}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#D4AF37]/85 text-[#0C2326] text-xs font-semibold hover:bg-[#D4AF37] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
            Sair do modo Live
          </button>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto py-8 space-y-8 flex-1 flex flex-col justify-center">
        {campaign.demoMode && (
          <div className="text-center text-xs font-medium text-[#0C2326] bg-[#D4AF37] rounded-xl px-4 py-2 max-w-xl mx-auto">
            MODO DEMONSTRAÇÃO — Resultados exibidos apenas para validação visual da transmissão.
          </div>
        )}

        {!drawResult ? (
          <div className="max-w-xl mx-auto text-center space-y-4 bg-white/5 border border-white/15 rounded-3xl p-8">
            <Award className="w-12 h-12 text-[#D4AF37] mx-auto" />
            <h2 className="text-2xl font-display font-semibold">
              Aguardando registro oficial da apuração
            </h2>
            <p className="text-sm text-white/80 leading-relaxed">
              Quando a administração registrar os números contemplados no painel administrativo, a revelação dos 4 prêmios aparecerá aqui automaticamente.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {orderedPrizes.map((prize) => {
                const winner = drawResult.winners.find((w) => w.rank === prize.rank);
                const isRevealed = revealedRanks.includes(prize.rank);

                return (
                  <motion.div
                    key={prize.rank}
                    layout
                    className={`rounded-3xl border p-5 flex flex-col justify-between gap-5 transition-colors ${
                      prize.rank === 1
                        ? 'bg-white/12 border-[#D4AF37]/60'
                        : 'bg-white/8 border-white/20'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#D4AF37] uppercase tracking-wider">
                          {prize.rank}º Prêmio
                        </span>
                        <span className="text-white/70">Apuração auditada</span>
                      </div>

                      <div className="aspect-[4/3] rounded-2xl overflow-hidden bg-white/10">
                        {prize.imageUrl ? (
                          <img
                            src={prize.imageUrl}
                            alt={prize.title}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#D4AF37]">
                            <Award className="w-10 h-10" />
                          </div>
                        )}
                      </div>

                      <h3 className="text-lg font-display font-semibold text-white leading-snug">
                        {prize.title}
                      </h3>
                    </div>

                    <div className="pt-4 border-t border-white/15">
                      {isRevealed && winner ? (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                          className="text-center space-y-2 py-2"
                        >
                          <p className="text-xs text-white/75 uppercase tracking-wider">
                            Número contemplado
                          </p>
                          <div className="inline-flex items-center justify-center px-6 py-3 rounded-2xl bg-[#D4AF37] text-[#0C2326] text-4xl font-mono font-bold tabular-nums shadow-lg">
                            {winner.winningNumber}
                          </div>
                          <p className="text-base font-semibold text-white pt-1">
                            {winner.winnerDisplayName}
                          </p>
                        </motion.div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleReveal(prize.rank)}
                          className="w-full min-h-[52px] rounded-2xl bg-[#D4AF37] hover:bg-[#C29E2B] text-[#0C2326] font-semibold text-sm transition-colors cursor-pointer"
                        >
                          Revelar {prize.rank}º Prêmio
                        </button>
                      )}
                    </div>
                  </motion.div>
                );
              })}
            </div>

            <div className="max-w-3xl mx-auto w-full bg-white/8 border border-white/15 rounded-2xl p-4 sm:p-5 text-xs text-white/85 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#16B8BA] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-white">Método: {drawResult.method}</p>
                  {drawResult.methodReference && (
                    <p className="text-white/75 mt-0.5">Referência: {drawResult.methodReference}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-white/75 shrink-0">
                <Lock className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>
                  Registrado em{' '}
                  {drawResult.drawnAt
                    ? formatDateTimeBR(drawResult.drawnAt.toDate())
                    : 'tempo real'}
                </span>
              </div>
            </div>
          </>
        )}
      </main>

      <footer className="max-w-5xl w-full mx-auto pt-4 border-t border-white/10 text-center text-xs text-white/65">
        Transmissão segura — Telefones e comprovantes não são exibidos publicamente.
      </footer>
    </div>
  );
}
