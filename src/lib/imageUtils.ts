import { DEFAULT_CAMPAIGN_CONFIG } from './defaultCampaign';
import type { CampaignConfig, CampaignImageDoc, CampaignImageId, PrizeItem } from '../types/raffle';

export interface CompressedImageResult {
  imageId: CampaignImageId;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
}

const MAX_FIRESTORE_IMAGE_BYTES = 360_000;

function loadImageElement(file: File): Promise<{ img: HTMLImageElement; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, cleanup: () => URL.revokeObjectURL(objectUrl) });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível ler o arquivo de imagem selecionado.'));
    };
    img.src = objectUrl;
  });
}

export async function compressImageForFirestore(
  file: File,
  imageId: CampaignImageId,
  options?: { maxDimension?: number; maxBytes?: number }
): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (JPG, PNG ou WebP).');
  }

  const maxDimension = options?.maxDimension ?? (imageId === 'logo' ? 512 : 1200);
  const maxBytes = options?.maxBytes ?? MAX_FIRESTORE_IMAGE_BYTES;

  const { img, cleanup } = await loadImageElement(file);
  try {
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('A imagem selecionada possui dimensões inválidas.');
    }

    let scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    let targetW = Math.max(1, Math.round(srcW * scale));
    let targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Navegador sem suporte a processamento de imagem (Canvas).');
    }

    const qualities = [0.84, 0.72, 0.58, 0.45, 0.34];
    let bestDataUrl = '';

    for (let pass = 0; pass < 3; pass++) {
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      for (const quality of qualities) {
        const candidate = canvas.toDataURL('image/jpeg', quality);
        bestDataUrl = candidate;
        if (candidate.length <= maxBytes) {
          return {
            imageId,
            dataUrl: candidate,
            mimeType: 'image/jpeg',
            width: targetW,
            height: targetH,
            byteSize: candidate.length,
          };
        }
      }

      // Reduce dimensions proportionally while preserving exact original aspect ratio
      scale *= 0.75;
      const minScale = Math.min(1, 160 / Math.max(srcW, srcH));
      const nextScale = Math.max(scale, minScale);
      targetW = Math.max(1, Math.round(srcW * nextScale));
      targetH = Math.max(1, Math.round(srcH * nextScale));
    }

    if (bestDataUrl.length > 440_000) {
      throw new Error(
        'A imagem é muito pesada mesmo após a compressão. Escolha uma foto menor.'
      );
    }

    return {
      imageId,
      dataUrl: bestDataUrl,
      mimeType: 'image/jpeg',
      width: targetW,
      height: targetH,
      byteSize: bestDataUrl.length,
    };
  } finally {
    cleanup();
  }
}

export function resolveCampaignImage(
  rawUrl: string | undefined,
  cloudImages: Partial<Record<CampaignImageId, CampaignImageDoc>>
): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('cloud:')) {
    const key = rawUrl.slice(6) as CampaignImageId;
    return cloudImages[key]?.dataUrl || '';
  }
  return rawUrl;
}

export function resolveCampaignWithImages(
  campaign: CampaignConfig,
  cloudImages: Partial<Record<CampaignImageId, CampaignImageDoc>>
): CampaignConfig {
  const resolvePrize = (idx: 0 | 1 | 2 | 3): PrizeItem => {
    const base = campaign.prizes[idx] ?? DEFAULT_CAMPAIGN_CONFIG.prizes[idx];
    return {
      ...base,
      rank: (idx + 1) as 1 | 2 | 3 | 4,
      imageUrl: resolveCampaignImage(base?.imageUrl, cloudImages),
    };
  };

  return {
    ...campaign,
    logoUrl: resolveCampaignImage(campaign.logoUrl, cloudImages),
    prizes: [resolvePrize(0), resolvePrize(1), resolvePrize(2), resolvePrize(3)],
  };
}
