import type { RaffleNumber, Reservation } from '../types/raffle';

export interface EligibleNumbersReport {
  paidCodes: string[];
  totalPaid: number;
  totalUnpaid: number;
  checkedAtIso: string;
}

export function extractVerifiedPaidCodes(
  paidNumbers: RaffleNumber[],
  paidReservations: Reservation[],
  totalGridSize = 200
): EligibleNumbersReport {
  const paidResMap = new Map<string, Reservation>();
  for (const res of paidReservations) {
    if (res.status === 'paid' && res.reservationId) {
      paidResMap.set(res.reservationId, res);
    }
  }

  const verifiedSet = new Set<string>();
  for (const num of paidNumbers) {
    if (num.status !== 'paid' || !num.reservationId) continue;
    const linkedRes = paidResMap.get(num.reservationId);
    if (!linkedRes || linkedRes.status !== 'paid') continue;

    const normalizedCode = String(num.number ?? num.code).replace(/\D/g, '').padStart(3, '0');
    if (linkedRes.numbers.includes(normalizedCode)) {
      verifiedSet.add(normalizedCode);
    }
  }

  const paidCodes = Array.from(verifiedSet).sort((a, b) => Number(a) - Number(b));
  const totalPaid = paidCodes.length;
  const totalUnpaid = Math.max(0, totalGridSize - totalPaid);

  return {
    paidCodes,
    totalPaid,
    totalUnpaid,
    checkedAtIso: new Date().toISOString(),
  };
}

export function formatPaidNumbersCommaList(paidCodes: string[]): string {
  return paidCodes.map((c) => c.replace(/\D/g, '').padStart(3, '0')).join(', ');
}

export function buildEligiblePaidNumbersCsv(paidCodes: string[]): string {
  const lines = ['numero,status'];
  for (const code of paidCodes) {
    const clean = code.replace(/\D/g, '').padStart(3, '0');
    lines.push(`${clean},paid`);
  }
  return lines.join('\r\n');
}
