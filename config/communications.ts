// config/communications.ts
// SMS, Push Notification, and WhatsApp configuration.
// Used for mandatory statutory notices under Chit Funds Act 1982:
//   — Sec 27: 7-day auction notice to all subscribers
//   — Sec 32: 14-day default cure notice before substitution
// Providers: MSG91 (SMS/OTP) | Firebase (push) | fallback: console log
// All keys loaded from .env — never hardcoded.

if (!process.env.MSG91_AUTH_KEY) {
    console.warn('[SMS] MSG91_AUTH_KEY not set — SMS will log to console only.');
}
if (!process.env.FIREBASE_SERVER_KEY) {
    console.warn('[Push] FIREBASE_SERVER_KEY not set — push notifications will be in-app only.');
}

// ── MSG91 (SMS + OTP — TRAI DLT registered) ──────────────────────────────────
export const MSG91_CONFIG = {
    authKey:    process.env.MSG91_AUTH_KEY      || '',
    senderId:   process.env.MSG91_SENDER_ID     || 'TRUSTB',  // 6-char TRAI registered sender ID
    baseUrl:    process.env.MSG91_BASE_URL      || 'https://api.msg91.com/api/v5',
    timeout:    parseInt(process.env.MSG91_TIMEOUT_MS || '8000'),
    // DLT-approved template IDs (mandatory for transactional SMS in India)
    templates: {
        otpLogin:          process.env.MSG91_TEMPLATE_OTP_LOGIN          || '',
        otpRegistration:   process.env.MSG91_TEMPLATE_OTP_REGISTER       || '',
        auctionNotice:     process.env.MSG91_TEMPLATE_AUCTION_NOTICE     || '', // Sec 27: 7-day notice
        defaultNotice:     process.env.MSG91_TEMPLATE_DEFAULT_NOTICE     || '', // Sec 32: 14-day notice
        paymentReminder:   process.env.MSG91_TEMPLATE_PAYMENT_REMINDER   || '',
        payoutAlert:       process.env.MSG91_TEMPLATE_PAYOUT_ALERT       || '',
    },
} as const;

// ── Firebase Cloud Messaging (Push Notifications) ────────────────────────────
export const FIREBASE_CONFIG = {
    serverKey:   process.env.FIREBASE_SERVER_KEY  || '',
    projectId:   process.env.FIREBASE_PROJECT_ID  || '',
    baseUrl:     'https://fcm.googleapis.com/fcm/send',
    timeout:     parseInt(process.env.FIREBASE_TIMEOUT_MS || '8000'),
} as const;

// ── Communication channel priority ───────────────────────────────────────────
// For statutory legal notices, all available channels must fire (belt + suspenders).
export const NOTICE_CHANNELS = {
    // Sec 27 CFA — 7-day auction notice
    auctionNotice:  ['SMS', 'IN_APP', 'EMAIL'] as const,
    // Sec 32 CFA — 14-day default cure notice (failure to send = cannot substitute)
    defaultNotice:  ['SMS', 'IN_APP', 'EMAIL'] as const,
    // General payment reminders
    paymentReminder: ['IN_APP', 'SMS'] as const,
} as const;

export const COMMS_STATUS = {
    smsActive:   !!process.env.MSG91_AUTH_KEY,
    pushActive:  !!process.env.FIREBASE_SERVER_KEY,
} as const;
