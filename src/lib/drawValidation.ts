import { maskDisplayNameForLive } from './formatters';
import type { DrawWinnerItem, NumberStatus, RaffleNumber, Reservation } from '../types/raffle';

const NUMBER_STATUS_LABELS: Record<NumberStatus, string> = {
  available: 'Disponível (não vendido)',
  reserved: 'Reservado (pagamento não confirmado)',
  pending_review: 'Pagamento em análise (aguardando confirmação manual)',
  paid: 'Pagamento confirmado',
};

export function normalizeDrawCode(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  const num = Number(digits);
  if (!Number.isInteger(num) || num < 1 || num > 200) {
    return null;
  }
  return String(num).padStart(3, '0');
}

export function getNumberStatusLabel(status?: NumberStatus): string {
  if (!status) return 'Não inicializado';
  return NUMBER_STATUS_LABELS[status] ?? status;
}

export interface DrawSlotVerificationInput {
  rank: 1 | 2 | 3 | 4;
  rawCode: string;
  prizeTitle: string;
  numberDoc?: RaffleNumber | null;
  reservationDoc?: Reservation | null;
}

export function validateAndBuildDrawWinners(
  slots: DrawSlotVerificationInput[]
): DrawWinnerItem[] {
  if (slots.length < 3 || slots.length > 4) {
    throw new Error('Quantidade inválida de premiações para registro da apuração.');
  }
  const normalizedCodes: string[] = [];

  for (const slot of slots) {
    const clean = normalizeDrawCode(slot.rawCode);
    if (!clean) {
      throw new Error(`Informe um número válido entre 001 e 200 para o ${slot.rank}º Prêmio.`);
    }
    normalizedCodes.push(clean);
  }

  if (new Set(normalizedCodes).size !== slots.length) {
    throw new Error(
      `Não é permitido repetir o mesmo número em premiações diferentes. Informe ${slots.length} números distintos.`
    );
  }

  return slots.map((slot, idx) => {
    const code = normalizedCodes[idx];
    const numDoc = slot.numberDoc;
    const resDoc = slot.reservationDoc;

    if (!numDoc) {
      throw new Error(
        `O número ${code} (${slot.rank}º Prêmio) não foi encontrado na grade oficial do Firestore.`
      );
    }

    if (numDoc.status !== 'paid') {
      throw new Error(
        `Não é possível registrar a apuração: o número ${code} (${slot.rank}º Prêmio) está como "${getNumberStatusLabel(numDoc.status)}" e não possui pagamento confirmado.`
      );
    }

    if (!numDoc.reservationId || !resDoc || resDoc.status !== 'paid') {
      throw new Error(
        `Não é possível registrar a apuração: o número ${code} (${slot.rank}º Prêmio) não possui uma reserva com pagamento confirmado vinculada no Firestore.`
      );
    }

    if (!resDoc.numbers.includes(code)) {
      throw new Error(
        `Inconsistência detectada: o número ${code} (${slot.rank}º Prêmio) não consta na reserva ${resDoc.reservationId}.`
      );
    }

    return {
      rank: slot.rank,
      prizeTitle: slot.prizeTitle || `${slot.rank}º Prêmio`,
      winningNumber: code,
      winnerDisplayName: maskDisplayNameForLive(resDoc.fullName),
    };
  });
}
