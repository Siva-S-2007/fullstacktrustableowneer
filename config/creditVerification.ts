// config/creditVerification.ts
// Credit bureau and identity verification configuration.
// Used during payout security verification (Sec 30 CFA — NON-WAIVABLE gate):
//   — Guarantor credit check before prize payout
//   — Subscriber credit scoring during enrollment (optional, owner-configured)
// Providers: CIBIL (TransUnion) | Experian | CRIF HighMark
// All keys loaded from .env — never hardcoded.

if (!process.env.CIBIL_API_KEY && !process.env.EXPERIAN_API_KEY) {
    console.warn('[Credit] No credit bureau API keys set — credit checks will be SKIPPED. Set CIBIL_API_KEY or EXPERIAN_API_KEY before enabling guarantor verification.');
}

// ── TransUnion CIBIL ──────────────────────────────────────────────────────────
export const CIBIL_CONFIG = {
    baseUrl:   process.env.CIBIL_BASE_URL   || 'https://api.cibil.com/v3',
    apiKey:    process.env.CIBIL_API_KEY    || '',
    clientId:  process.env.CIBIL_CLIENT_ID  || '',
    timeout:   parseInt(process.env.CIBIL_TIMEOUT_MS || '15000'),
    // Minimum score to approve a guarantor (owner-configurable via owner_settings)
    defaultMinScore: parseInt(process.env.CIBIL_MIN_SCORE || '650'),
} as const;

// ── Experian India ────────────────────────────────────────────────────────────
export const EXPERIAN_CONFIG = {
    baseUrl:   process.env.EXPERIAN_BASE_URL   || 'https://api.experian.in/v2',
    apiKey:    process.env.EXPERIAN_API_KEY    || '',
    clientId:  process.env.EXPERIAN_CLIENT_ID  || '',
    timeout:   parseInt(process.env.EXPERIAN_TIMEOUT_MS || '15000'),
    defaultMinScore: parseInt(process.env.EXPERIAN_MIN_SCORE || '650'),
} as const;

// ── Active provider ───────────────────────────────────────────────────────────
// Priority: CIBIL → Experian → NONE
export type CreditProvider = 'CIBIL' | 'EXPERIAN' | 'NONE';

export const ACTIVE_CREDIT_PROVIDER: CreditProvider =
    process.env.CIBIL_API_KEY    ? 'CIBIL'    :
    process.env.EXPERIAN_API_KEY ? 'EXPERIAN' :
    'NONE';

// When NONE, payout step 2 (security verification) must be manually approved by owner
export const CREDIT_VERIFICATION_STATUS = {
    active:   ACTIVE_CREDIT_PROVIDER !== 'NONE',
    provider: ACTIVE_CREDIT_PROVIDER,
} as const;
