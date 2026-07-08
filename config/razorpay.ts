// config/razorpay.ts
// Mirrors the pattern of config/db.ts — single shared instance, imported everywhere.

import Razorpay from 'razorpay';
import crypto from 'crypto';

let razorpayInstance: any = null;

if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    console.warn('[Razorpay] RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET missing in environment. Razorpay will run in MOCK mode.');
} else {
    if (process.env.RAZORPAY_WEBHOOK_SECRET === 'test_webhook_secret_123') {
        console.warn(
            '[Razorpay] WARNING: RAZORPAY_WEBHOOK_SECRET is still the placeholder value. ' +
            'Replace it in .env with the real secret from your Razorpay dashboard ' +
            '(Settings → Webhooks → Secret) before processing live payments.'
        );
    }
    try {
        razorpayInstance = new Razorpay({
            key_id: process.env.RAZORPAY_KEY_ID,
            key_secret: process.env.RAZORPAY_KEY_SECRET,
        });
    } catch (err) {
        console.error('[Razorpay] Failed to initialize Razorpay SDK client:', err);
    }
}

export function getRazorpayClient() {
    if (!razorpayInstance) {
        throw new Error('Razorpay SDK client is not initialized because RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET are missing.');
    }
    return razorpayInstance;
}

const razorpay = new Proxy({} as any, {
    get(target, prop) {
        if (prop === 'then') return undefined;
        const client = getRazorpayClient();
        const value = client[prop];
        if (typeof value === 'function') {
            return value.bind(client);
        }
        return value;
    }
});

/**
 * Verifies the signature returned by Razorpay Checkout on the client
 * (used by PAY-04 / confirm).
 */
export function verifyCheckoutSignature(
    orderId: string,
    paymentId: string,
    signature: string
): boolean {
    const expected = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET as string)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');
    // timingSafeEqual avoids leaking info via comparison timing
    const a = Buffer.from(expected);
    const b = Buffer.from(signature || '');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Verifies the X-Razorpay-Signature header on the server-to-server webhook.
 * NOTE: needs the RAW request body (Buffer), not the parsed JSON object.
 */
export function verifyWebhookSignature(
    rawBody: Buffer,
    signature: string
): boolean {
    const expected = crypto
        .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET as string)
        .update(rawBody)
        .digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature || '');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default razorpay;
