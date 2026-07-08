// config/ekyc.ts
// eKYC (Aadhaar OTP — UIDAI via certified KSA) and eSign (Digio / eMudhra) config.
// Providers: IDfy, CAMS, DigiLocker for eKYC | Digio, eMudhra, NSDL for eSign.
// All keys loaded from .env — never hardcoded.

if (!process.env.EKYC_API_KEY) {
    console.warn('[eKYC] EKYC_API_KEY not set — Aadhaar OTP eKYC will run in MOCK mode.');
}
if (!process.env.ESIGN_API_KEY) {
    console.warn('[eSign] ESIGN_API_KEY not set — eSign will run in MOCK mode (SHA-256 hash stub).');
}

// ── eKYC Provider (Aadhaar OTP — UIDAI KSA certified) ────────────────────────
// Supported providers: 'IDFY' | 'CAMS' | 'DIGILOCKER' | 'MOCK'
export const EKYC_CONFIG = {
    provider:      (process.env.EKYC_PROVIDER  || 'MOCK') as 'IDFY' | 'CAMS' | 'DIGILOCKER' | 'MOCK',
    baseUrl:       process.env.EKYC_BASE_URL   || '',
    apiKey:        process.env.EKYC_API_KEY    || '',
    clientId:      process.env.EKYC_CLIENT_ID  || '',
    timeout:       parseInt(process.env.EKYC_TIMEOUT_MS || '15000'),
    // OTP validity window (UIDAI mandates 10 min max)
    otpTtlMinutes: parseInt(process.env.EKYC_OTP_TTL_MINUTES || '10'),
} as const;

// ── eSign Provider (Aadhaar-based DSC — IT Act 2000 Sec 5) ───────────────────
// Supported providers: 'DIGIO' | 'EMUDHRA' | 'NSDL' | 'MOCK'
export const ESIGN_CONFIG = {
    provider:      (process.env.ESIGN_PROVIDER  || 'MOCK') as 'DIGIO' | 'EMUDHRA' | 'NSDL' | 'MOCK',
    baseUrl:       process.env.ESIGN_BASE_URL   || '',
    apiKey:        process.env.ESIGN_API_KEY    || '',
    clientId:      process.env.ESIGN_CLIENT_ID  || '',
    webhookSecret: process.env.ESIGN_WEBHOOK_SECRET || '',
    timeout:       parseInt(process.env.ESIGN_TIMEOUT_MS || '30000'),
    // Documents requiring Aadhaar eSign per CFA / IT Act
    requiredDocTypes: [
        'CHIT_AGREEMENT',
        'AUCTION_MINUTES',
        'SURETY_BOND',
        'PAYOUT_DEED',
        'TRANSFER_DEED',
        'SUBSTITUTION_ORDER',
    ],
} as const;

export const EKYC_STATUS = {
    ekycActive:  !!process.env.EKYC_API_KEY,
    esignActive: !!process.env.ESIGN_API_KEY,
} as const;
