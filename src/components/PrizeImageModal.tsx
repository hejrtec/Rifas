import { useEffect } from 'react';
import { X } from 'lucide-react';

interface PrizeImageModalProps {
  open: boolean;
  imageUrl: string;
  title: string;
  subtitle?: string;
  description?: string;
  onClose: () => void;
}

export function PrizeImageModal({
  open,
  imageUrl,
  title,
  subtitle,
  description,
  onClose,
}: PrizeImageModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open || !imageUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-2xl rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
          <div className="min-w-0">
            {subtitle && (
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9A7B16]">
                {subtitle}
              </p>
            )}
            <h3 className="text-base sm:text-lg font-display font-semibold text-[#0C2326] truncate">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar visualização ampliada"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-[#D4AF37] text-[#0C2326] hover:bg-[#C29E2B] transition-colors flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="bg-white p-4 sm:p-6 flex items-center justify-center overflow-auto flex-1">
          <img
            src={imageUrl}
            alt={title}
            className="max-w-full max-h-[70vh] w-auto h-auto object-contain object-center rounded-lg"
            referrerPolicy="no-referrer"
          />
        </div>

        {description && (
          <div className="px-5 py-3.5 border-t border-slate-100 bg-[#F8FAFB] text-xs sm:text-sm text-[#4A6569] leading-relaxed">
            {description}
          </div>
        )}
      </div>
    </div>
  );
}
