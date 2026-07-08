// config/govApis.ts
// Government API configuration — MCA21, GSTIN, PAN validation
// All keys loaded from .env — never hardcoded.

if (!process.env.MCA21_API_KEY) {
    console.warn('[GovAPIs] MCA21_API_KEY not set — CIN verification will be skipped.');
}
if (!process.env.GST_API_KEY) {
    console.warn('[GovAPIs] GST_API_KEY not set — GSTIN verification will be skipped.');
}
if (!process.env.PAN_API_KEY) {
    console.warn('[GovAPIs] PAN_API_KEY not set — PAN verification will be skipped.');
}

// ── MCA21 (Company CIN verification — Sec 3 Companies Act 2013) ──────────────
export const MCA21_CONFIG = {
    baseUrl:  process.env.MCA21_BASE_URL  || 'https://api.mca.gov.in/MCA21/v1',
    apiKey:   process.env.MCA21_API_KEY   || '',
    timeout:  parseInt(process.env.MCA21_TIMEOUT_MS || '10000'),
} as const;

// ── GSTIN (GST verification — GST Council API) ────────────────────────────────
export const GST_CONFIG = {
    baseUrl:  process.env.GST_BASE_URL    || 'https://api.gst.gov.in/commonapi/v1.1',
    apiKey:   process.env.GST_API_KEY     || '',
    username: process.env.GST_USERNAME    || '',
    timeout:  parseInt(process.env.GST_TIMEOUT_MS || '10000'),
} as const;

// ── PAN Validation (Income Tax Dept — via NSDL/Protean or Sandbox) ───────────
export const PAN_CONFIG = {
    baseUrl:  process.env.PAN_BASE_URL    || 'https://api.protean-tinpan.com/v1',
    apiKey:   process.env.PAN_API_KEY     || '',
    timeout:  parseInt(process.env.PAN_TIMEOUT_MS || '8000'),
} as const;

// ── Shared helper: is a config active (key present)? ─────────────────────────
export const GOV_API_STATUS = {
    mca21Active: !!process.env.MCA21_API_KEY,
    gstActive:   !!process.env.GST_API_KEY,
    panActive:   !!process.env.PAN_API_KEY,
} as const;
