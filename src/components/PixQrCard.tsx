import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, QrCode } from 'lucide-react';
import { fetchApiJson } from '../lib/apiClient';
import { formatBRL } from '../lib/formatters';
import type { PixKeyType } from '../types/raffle';

const PIX_TYPE_LABELS: Record<PixKeyType, string> = {
  cpf: 'CPF',
  cnpj: 'CNPJ',
  email: 'E-mail',
  phone: 'Telefone',
  random: 'Chave aleatória',
};

interface PixQrCardProps {
  pixKey: string;
  pixKeyType?: PixKeyType;
  merchantName: string;
  merchantCity: string;
  amount: number;
  txid: string;
  demoMode: boolean;
}

export function PixQrCard({
  pixKey,
  pixKeyType,
  merchantName,
  merchantCity,
  amount,
  txid,
  demoMode,
}: PixQrCardProps) {
  const [brCode, setBrCode] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [pixError, setPixError] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    let active = true;
    async function build() {
      if (!pixKey.trim()) {
        setBrCode('');
        setQrDataUrl('');
        setPixError('');
        return;
      }
      setPixError('');
      try {
        const data = await fetchApiJson<{ payload: string }>(
          '/api/pix/payload',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pixKey, merchantName, merchantCity, amount, txid }),
          },
          'Não foi possível gerar o QR Code Pix.'
        );
        if (!active || !data.payload) return;
        setBrCode(data.payload);
        const url = await QRCode.toDataURL(data.payload, {
          width: 240,
          margin: 2,
          color: { dark: '#07565F', light: '#FFFFFF' },
        });
        if (active) setQrDataUrl(url);
      } catch (err) {
        if (active) {
          setBrCode('');
          setQrDataUrl('');
          setPixError(
            err instanceof Error
              ? err.message
              : 'Não foi possível gerar o QR Code Pix no momento.'
          );
        }
      }
    }
    build();
    return () => {
      active = false;
    };
  }, [pixKey, merchantName, merchantCity, amount, txid]);

  const handleCopy = async (value: string, type: 'key' | 'code') => {
    try {
      await navigator.clipboard.writeText(value);
      if (type === 'key') {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2000);
      } else {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 2000);
      }
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="border border-slate-200 rounded-2xl p-4 sm:p-5 bg-[#F8FAFB] space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#07565F]">
          <QrCode className="w-4 h-4 text-[#16B8BA]" />
          <span>Pagamento via Pix ({merchantName || 'Ilê Ìṣọ̀kan'})</span>
        </div>
        <span className="text-sm font-mono font-semibold text-[#0C2326] tabular-nums">
          {formatBRL(amount)}
        </span>
      </div>

      {demoMode && (
        <div className="text-xs text-[#7C620F] bg-[#D4AF37]/15 border border-[#D4AF37]/40 rounded-xl px-3 py-2">
          Modo demonstração ativo: não realize transferências financeiras reais nesta etapa de testes.
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div className="w-40 h-40 shrink-0 rounded-xl bg-white border border-slate-200 flex items-center justify-center p-2">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="QR Code Pix"
              className="w-full h-full object-contain"
              referrerPolicy="no-referrer"
            />
          ) : (
            <QrCode className="w-12 h-12 text-slate-300" />
          )}
        </div>

        <div className="w-full space-y-3 min-w-0">
          <div>
            <p className="text-xs text-[#4A6569] mb-1">
              Chave Pix{pixKeyType ? ` (${PIX_TYPE_LABELS[pixKeyType]})` : ''}
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs font-mono bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-[#0C2326] truncate">
                {pixKey || 'Chave não configurada'}
              </code>
              <button
                type="button"
                onClick={() => handleCopy(pixKey, 'key')}
                disabled={!pixKey}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey ? 'Copiada' : 'Copiar chave'}
              </button>
            </div>
          </div>

          {brCode && (
            <div>
              <p className="text-xs text-[#4A6569] mb-1">Pix Copia e Cola</p>
              <button
                type="button"
                onClick={() => handleCopy(brCode, 'code')}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#D4AF37] text-[#0C2326] text-xs font-semibold hover:bg-[#C29E2B] transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode ? 'Código Pix copiado!' : 'Copiar código Pix Copia e Cola'}
              </button>
            </div>
          )}
          {pixError && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {pixError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
