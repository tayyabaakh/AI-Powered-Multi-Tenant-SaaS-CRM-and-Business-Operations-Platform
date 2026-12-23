/**
 * The sales pipeline: the only definition of stages, their labels and their rules.
 *
 * The database type, the API and the frontend all use this file, so they cannot drift apart.
 * The frontend imports it as source, so it must not import anything.
 */
export const DEAL_STAGES = [
  'lead',
  'qualified',
  'proposal',
  'negotiation',
  'closed_won',
  'closed_lost',
] as const;

export type DealStage = (typeof DEAL_STAGES)[number];

export const DEAL_STAGE_LABELS: Record<DealStage, string> = {
  lead: 'Lead',
  qualified: 'Qualified',
  proposal: 'Proposal',
  negotiation: 'Negotiation',
  closed_won: 'Closed Won',
  closed_lost: 'Closed Lost',
};

/** The probability in percent that a deal gets when it enters a stage. */
export const STAGE_PROBABILITY: Record<DealStage, number> = {
  lead: 10,
  qualified: 25,
  proposal: 50,
  negotiation: 75,
  closed_won: 100,
  closed_lost: 0,
};

export const isClosedStage = (stage: DealStage): boolean =>
  stage === 'closed_won' || stage === 'closed_lost';

/**
 * Currencies to choose from. Values are stored with two decimals, so currencies with three,
 * such as the Kuwaiti dinar, are left out.
 */
export const DEAL_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'AED',
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EGP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'JPY',
  'KES',
  'KRW',
  'MAD',
  'MXN',
  'MYR',
  'NGN',
  'NOK',
  'NZD',
  'PHP',
  'PKR',
  'PLN',
  'QAR',
  'RON',
  'SAR',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'TWD',
  'UAH',
  'VND',
  'ZAR',
] as const;

export type DealCurrency = (typeof DEAL_CURRENCIES)[number];

/** Money is text such as `1250.50`, never a floating-point number. */
export const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;
