import pool from '../config/db';
import { MSG91_CONFIG, FIREBASE_CONFIG, COMMS_STATUS } from '../config/communications';

// ── Internal: MSG91 SMS ───────────────────────────────────────────────────────
async function sendSms(phone: string, message: string, templateId?: string): Promise<void> {
    if (!COMMS_STATUS.smsActive) return;
    try {
        const payload: Record<string, any> = {
            sender:   MSG91_CONFIG.senderId,
            route:    '4',                      // Transactional route
            country:  '91',
            sms: [{ message, to: [phone.replace(/^\+91/, '')] }],
        };
        if (templateId) payload.template_id = templateId;

        const res = await fetch(`${MSG91_CONFIG.baseUrl}/flow/`, {
            method:  'POST',
            headers: {
                'authkey':      MSG91_CONFIG.authKey,
                'content-type': 'application/json',
            },
            body:    JSON.stringify(payload),
            signal:  AbortSignal.timeout(MSG91_CONFIG.timeout),
        });
        if (!res.ok) console.error(`[SMS] MSG91 error ${res.status} for ${phone}`);
    } catch (err: any) {
        console.error('[SMS] MSG91 dispatch failed:', err.message);
    }
}

// ── Internal: Firebase Push ───────────────────────────────────────────────────
async function sendPush(fcmToken: string, title: string, body: string): Promise<void> {
    if (!COMMS_STATUS.pushActive || !fcmToken) return;
    try {
        const res = await fetch(FIREBASE_CONFIG.baseUrl, {
            method:  'POST',
            headers: {
                Authorization:  `key=${FIREBASE_CONFIG.serverKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ to: fcmToken, notification: { title, body } }),
            signal: AbortSignal.timeout(FIREBASE_CONFIG.timeout),
        });
        if (!res.ok) console.error(`[Push] Firebase error ${res.status}`);
    } catch (err: any) {
        console.error('[Push] Firebase dispatch failed:', err.message);
    }
}

// ── Public: single entry point for all jobs and routes ───────────────────────
export async function sendNotification(
    userId:     string,
    type:       string,
    message:    string,
    opts?: {
        templateId?: string;        // MSG91 DLT template ID override
        channels?:   ('IN_APP' | 'SMS' | 'PUSH')[];  // defaults: ['IN_APP']
    }
): Promise<void> {
    const channels = opts?.channels ?? ['IN_APP'];

    // 1 — Always persist to notifications table (in-app)
    try {
        await pool.query(
            `INSERT INTO notifications (recipient_id, title, body, notification_type, channel)
             VALUES ($1, $2, $3, $4, 'IN_APP')`,
            [userId, type, message, type]
        );
    } catch (err: any) {
        console.error('[Notification] DB insert failed:', err.message);
    }

    // 2 — SMS and/or Push if requested and configured
    if (channels.includes('SMS') || channels.includes('PUSH')) {
        try {
            const profileRes = await pool.query(
                `SELECT phone, fcm_token FROM profiles WHERE id = $1`,
                [userId]
            );
            const profile = profileRes.rows[0];
            if (!profile) return;

            if (channels.includes('SMS') && profile.phone) {
                await sendSms(profile.phone, message, opts?.templateId);
            }
            if (channels.includes('PUSH') && profile.fcm_token) {
                await sendPush(profile.fcm_token, type, message);
            }
        } catch (err: any) {
            console.error('[Notification] Profile lookup failed:', err.message);
        }
    }

    // 3 — Dev fallback log when no external channels are configured
    if (!COMMS_STATUS.smsActive && !COMMS_STATUS.pushActive) {
        console.log(`[NOTIFY][${type}] → ${userId}: ${message}`);
    }
}

// Backwards-compatible alias so existing callers don't break
export const sendMockNotification = sendNotification;
