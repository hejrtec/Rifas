/**
 * Security Rule Verification Scenarios ("Dirty Dozen+" — 15 Cenários Adversariais)
 * Valida tentativas diretas via SDK cliente sem passar pelo backend.
 * Execute contra o Firebase Emulator Suite (requer JVM) ou contra o banco configurado.
 */
export interface SecurityScenario {
  id: number;
  name: string;
  collection: string;
  expected: 'PERMISSION_DENIED';
  description: string;
}

export const SECURITY_TEST_SCENARIOS: SecurityScenario[] = [
  {
    id: 1,
    name: 'Unauthenticated Read on Reservations',
    collection: '/reservations',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta ler /reservations para coletar nomes e WhatsApp de terceiros.',
  },
  {
    id: 2,
    name: 'Unauthenticated List on Participant Lookups',
    collection: '/participantLookups',
    expected: 'PERMISSION_DENIED',
    description: 'Atacante tenta listar /participantLookups para enumerar participantes.',
  },
  {
    id: 3,
    name: 'Participant Self-Confirms Payment on Number',
    collection: '/raffleNumbers/001',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta atualizar raffleNumbers/001 diretamente para status: "paid".',
  },
  {
    id: 4,
    name: 'Participant Self-Confirms Payment on Reservation',
    collection: '/reservations/res_test_01',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta atualizar sua própria reserva para status: "paid" com ghost fields.',
  },
  {
    id: 5,
    name: 'Participant Alters Ticket Price or Campaign Config',
    collection: '/campaigns/main',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta alterar ticketPrice para 0.01 ou trocar pixKey em /campaigns/main.',
  },
  {
    id: 6,
    name: 'Third-Party Declares Payment on Someone Else Reservation',
    collection: '/reservations/res_other_01',
    expected: 'PERMISSION_DENIED',
    description: 'Terceiro lê reservationId na grade e tenta marcar pending_review sem paymentProofHash igual ao accessCodeHash.',
  },
  {
    id: 7,
    name: 'Premature Reservation Release (<48h)',
    collection: '/raffleNumbers/001',
    expected: 'PERMISSION_DENIED',
    description: 'Terceiro tenta liberar número reservado antes de completar 48 horas (reservedUntil > request.time).',
  },
  {
    id: 8,
    name: 'Releasing Pending Review Number',
    collection: '/raffleNumbers/001',
    expected: 'PERMISSION_DENIED',
    description: 'Tentativa de liberar número em status pending_review de volta para available.',
  },
  {
    id: 9,
    name: 'Manipulating 48-Hour Deadline',
    collection: '/reservations/res_time_hack',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta criar reserva via SDK cliente com reservedUntil de 30 dias ou reservedAt forjado.',
  },
  {
    id: 10,
    name: 'Altering Official Draw Results',
    collection: '/drawResults/main',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta criar ou modificar os resultados da apuração em /drawResults/main.',
  },
  {
    id: 11,
    name: 'Reading or Modifying Audit Logs',
    collection: '/auditLogs',
    expected: 'PERMISSION_DENIED',
    description: 'Não-admin tenta ler /auditLogs ou admin tenta editar/excluir um registro de auditoria.',
  },
  {
    id: 12,
    name: 'Admin Privilege Self-Escalation (UID or Email)',
    collection: '/admins/attacker_uid',
    expected: 'PERMISSION_DENIED',
    description: 'Participante tenta criar /admins/{uid} ou /adminEmails/{email} para obter acesso administrativo.',
  },
  {
    id: 13,
    name: 'Unverified Email Spoofing',
    collection: '/campaigns/main',
    expected: 'PERMISSION_DENIED',
    description: 'Conta com email administrativo mas email_verified == false tenta escrever no banco.',
  },
  {
    id: 14,
    name: 'Bypassing Backend Anti-Abuse Guard (No PoW / >10 Numbers / Price Mismatch)',
    collection: '/reservations/res_spam',
    expected: 'PERMISSION_DENIED',
    description: 'Script direto no SDK cliente ignora /api/guard/reserve e tenta reservar sem antiAbuseNonce válido, com >10 números ou valor adulterado.',
  },
  {
    id: 15,
    name: 'Extra Number Stealing (1 Paid Number Locking 2 Numbers in Grid)',
    collection: '/raffleNumbers/002',
    expected: 'PERMISSION_DENIED',
    description: 'Atacante tenta travar raffleNumbers/002 apontando para uma reserva cujo array numbers contém apenas ["001"].',
  },
  {
    id: 16,
    name: 'Unauthorized Write on Campaign Images',
    collection: '/campaignImages/logo',
    expected: 'PERMISSION_DENIED',
    description: 'Não-admin tenta substituir ou excluir a logomarca ou fotos dos prêmios em /campaignImages.',
  },
  {
    id: 17,
    name: 'Unpaid Number Registered in Draw Results',
    collection: '/drawResults/main',
    expected: 'PERMISSION_DENIED',
    description: 'Tentativa de registrar em /drawResults/main um número cujo status em /raffleNumbers não é "paid".',
  },
  {
    id: 18,
    name: 'Duplicate Winning Number Across Draw Prizes',
    collection: '/drawResults/main',
    expected: 'PERMISSION_DENIED',
    description: 'Tentativa de registrar o mesmo número contemplado em duas ou mais premiações diferentes em /drawResults/main.',
  },
  {
    id: 19,
    name: 'Non-Admin Delete on Reservations, Lookups, or Draw Results',
    collection: '/reservations/res_test_01',
    expected: 'PERMISSION_DENIED',
    description: 'Participante ou não-admin tenta excluir reservas, lookups ou o resultado da apuração para apagar registros ou reiniciar a rifa.',
  },
];
