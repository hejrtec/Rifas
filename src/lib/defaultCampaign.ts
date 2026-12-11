import type { CampaignConfig } from '../types/raffle';

export const DEFAULT_CAMPAIGN_CONFIG: CampaignConfig = {
  title: 'Rifa Solidária – Ilê Ìṣọ̀kan',
  purpose:
    'Manutenção das atividades culturais, sociais e comunitárias do Ilê Ìṣọ̀kan.',
  subtitle:
    'Ação beneficente em apoio às atividades comunitárias, culturais e sociais do Ilê Ìṣọ̀kan.',
  logoUrl: '/src/assets/images/ile_isokan_logo_1796831290818.jpg',
  ticketPrice: 20,
  pixKey: 'demonstracao.pix@ileisokan.org.br',
  pixKeyType: 'email',
  pixMerchantName: 'ILE ISOKAN',
  pixMerchantCity: 'SALVADOR',
  drawDateTimeIso: '2026-12-20T19:00',
  instagramHandle: '@ileisokan',
  instagramUrl: 'https://instagram.com/ileisokan',
  drawMethodText:
    'Apuração pelos três últimos algarismos da Loteria Federal ou sorteio auditado transmitido ao vivo pelo Instagram oficial, conforme regulamento autorizado.',
  regulationText: [
    '1. DA CAMPANHA: A Rifa Solidária – Ilê Ìṣọ̀kan é composta por 200 (duzentos) números sequenciais, numerados de 001 a 200.',
    '2. DAS RESERVAS: A seleção de números gera uma reserva temporária com validade de 48 (quarenta e oito) horas, contadas pelo relógio oficial do servidor. Caso o pagamento não seja informado dentro de 48 horas, os números retornam automaticamente à grade como disponíveis.',
    '3. DO PAGAMENTO PIX: O pagamento é realizado exclusivamente via Pix convencional (conta configurada pela administração). Após transferir, o participante deve clicar em "Já realizei o pagamento" para análise.',
    '4. DA CONFIRMAÇÃO: Os números em análise permanecem bloqueados até a conferência do extrato bancário pela administração. Somente após a confirmação manual do administrador os números são vinculados definitivamente ao participante.',
    '5. DA APURAÇÃO: O sorteio será realizado na data e horário divulgados, utilizando exclusivamente o método previsto no regulamento legalmente autorizado, com transmissão ao vivo no Instagram oficial do Ilê e registro permanente dos números contemplados.',
    '6. PRIVACIDADE: Dados pessoais (nome completo e WhatsApp) não são exibidos publicamente nem durante a transmissão ao vivo.',
  ].join('\n\n'),
  prizes: [
    {
      rank: 1,
      title: '1º Prêmio — Smartphone + Fone Sem Fio',
      description:
        'Conjunto completo com smartphone de última geração e fones sem fio na caixa lacrada.',
      imageUrl: '/src/assets/images/prize_first_gold_1796831292356.jpg',
    },
    {
      rank: 2,
      title: '2º Prêmio — Cesta Cultural e Gastronômica',
      description:
        'Cesta artesanal brasileira com café especial, mel silvestre, cacau amazônico e cerâmica feita à mão.',
      imageUrl: '/src/assets/images/prize_second_basket_1796831291908.jpg',
    },
    {
      rank: 3,
      title: '3º Prêmio — Caixa Presente Solidária Ilê Ìṣọ̀kan',
      description:
        'Kit especial comemorativo e vale-experiência oferecido pelos apoiadores da casa.',
      imageUrl: '/src/assets/images/prize_third_voucher_1796831292710.jpg',
    },
    {
      rank: 4,
      title: '4º Prêmio — Prêmio Especial Solidário',
      description:
        'Brinde especial oferecido pelos apoiadores em prol da campanha do Ilê Ìṣọ̀kan.',
      imageUrl: '',
    },
  ],
  demoMode: true,
  legalCompliance: {
    regulationsApproved: false,
    bankAccountValidated: false,
    legalAuthorizationConfirmed: false,
    authorizationReference: '',
  },
  campaignClosed: false,
  numbersInitialized: false,
};
