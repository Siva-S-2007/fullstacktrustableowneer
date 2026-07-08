import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import razorpay, { verifyCheckoutSignature } from '../config/razorpay';

const router = Router();

/**
 * PAY-01  GET /api/payments/pending
 * Returns:
 *   - pending_transactions: gateway orders started but not yet confirmed (status=PENDING)
 *   - upcoming_dues: active enrollments with no POSTED COLLECTION in the current month
 */
router.get('/pending', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const subscriberId = req.user!.id;

        const [pendingTx, upcomingDues] = await Promise.all([
            // Gateway-initiated payments not yet confirmed
            pool.query(
                `SELECT t.id, t.amount, t.type, t.status, t.created_at,
                        t.gateway_order_id, s.name AS scheme_name, se.ticket_number
                   FROM transactions t
                   JOIN scheme_enrollments se ON se.id = t.enrollment_id
                   JOIN schemes s ON s.id = t.scheme_id
                  WHERE se.subscriber_id = $1
                    AND t.status = 'PENDING'
                    AND t.type = 'COLLECTION'
                  ORDER BY t.created_at DESC`,
                [subscriberId]
            ),
            // Active enrollments with no POSTED collection this calendar month
            pool.query(
                `SELECT se.id AS enrollment_id, s.id AS scheme_id, s.name AS scheme_name,
                        s.monthly_due, se.ticket_number,
                        date_trunc('month', NOW()) AS due_month
                   FROM scheme_enrollments se
                   JOIN schemes s ON s.id = se.scheme_id
                  WHERE se.subscriber_id = $1
                    AND se.status = 'ACTIVE'
                    AND NOT EXISTS (
                        SELECT 1 FROM transactions t
                         WHERE t.enrollment_id = se.id
                           AND t.type = 'COLLECTION'
                           AND t.status = 'POSTED'
                           AND date_trunc('month', t.created_at) = date_trunc('month', NOW())
                    )`,
                [subscriberId]
            ),
        ]);

        res.json({
            data: {
                pending_transactions: pendingTx.rows,
                upcoming_dues: upcomingDues.rows,
            },
        });
    } catch (err: any) {
        console.error('[PAY-01 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch pending payments' });
    }
});

/**
 * PAY-02  GET /api/payments/history
 * Full payment history for the authenticated subscriber, most recent first.
 * Query params: limit (default 50), offset (default 0)
 */
router.get('/history', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const subscriberId = req.user!.id;
        const limit = Math.min(Number(req.query.limit) || 50, 200);
        const offset = Number(req.query.offset) || 0;

        const result = await pool.query(
            `SELECT t.id, t.amount, t.type, t.status, t.mode,
                    t.payment_date, t.created_at, t.utr, t.gateway_payment_id,
                    t.late_fee_amount, t.days_late,
                    s.name AS scheme_name, se.ticket_number
               FROM transactions t
               JOIN scheme_enrollments se ON se.id = t.enrollment_id
               JOIN schemes s ON s.id = t.scheme_id
              WHERE se.subscriber_id = $1
              ORDER BY t.created_at DESC
              LIMIT $2 OFFSET $3`,
            [subscriberId, limit, offset]
        );

        const countResult = await pool.query(
            `SELECT COUNT(*) AS total
               FROM transactions t
               JOIN scheme_enrollments se ON se.id = t.enrollment_id
              WHERE se.subscriber_id = $1`,
            [subscriberId]
        );

        res.json({
            data: result.rows,
            pagination: {
                total: Number(countResult.rows[0].total),
                limit,
                offset,
            },
        });
    } catch (err: any) {
        console.error('[PAY-02 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch payment history' });
    }
});

/**
 * PAY-03  POST /api/payments
 * Creates a pending transaction + a Razorpay order, returns the order
 * details the mobile app needs to open Razorpay Checkout.
 *
 * Replaces the /collections/mock-pay flow with a real gateway.
 */
router.post('/', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { enrollmentId, amount, monthNo } = req.body as {
            enrollmentId: string;
            amount: number;
            monthNo?: number;
        };

        if (!enrollmentId || !amount) {
            res.status(400).json({ error: 'enrollmentId and amount are required' });
            return;
        }
        if (amount <= 0) {
            res.status(400).json({ error: 'amount must be positive' });
            return;
        }

        // Ownership / validity check: this enrollment must exist and belong
        // to the authenticated subscriber. Mirrors the ownership check
        // pattern from your second /record handler.
        const enrollment = await pool.query(
            `SELECT se.id, se.scheme_id, se.subscriber_id
               FROM scheme_enrollments se
              WHERE se.id = $1 AND se.subscriber_id = $2`,
            [enrollmentId, req.user!.id]
        );

        if (enrollment.rows.length === 0) {
            res.status(403).json({ error: 'Unauthorized access to this enrollment' });
            return;
        }

        const schemeId = enrollment.rows[0].scheme_id;

        // 1. Create the Razorpay order. Amount is in paise (integer).
        const order = await razorpay.orders.create({
            amount: Math.round(amount * 100),
            currency: 'INR',
            receipt: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            notes: {
                enrollment_id: String(enrollmentId),
                scheme_id: String(schemeId),
                month_no: String(monthNo ?? ''),
            },
        });

        // 2. Insert a PENDING transaction now. It becomes PAID only after
        //    the webhook (or confirm) verifies the signature. Status is
        //    intentionally NOT 'POSTED'/'PAID' yet — money isn't real until verified.
        const tx = await pool.query(
            `INSERT INTO transactions
                (scheme_id, enrollment_id, amount, mode, type, status, gateway_order_id)
             VALUES ($1, $2, $3, 'ONLINE', 'COLLECTION', 'PENDING', $4)
             RETURNING *`,
            [schemeId, enrollmentId, amount, order.id]
        );

        res.status(201).json({
            payment_id: tx.rows[0].id,
            gateway_order_id: order.id,
            gateway_key: process.env.RAZORPAY_KEY_ID, // public key, safe to send to client
            amount: order.amount,
            currency: order.currency,
        });
    } catch (err: any) {
        console.error('[PAY-03 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to initiate payment' });
    }
});

/**
 * PAY-04  POST /api/payments/:id/confirm
 * Called by the app right after Razorpay Checkout succeeds on the client.
 * This is the FAST path so the user sees success immediately. The webhook
 * is the SOURCE OF TRUTH and will also fire — both are idempotent.
 */
router.post('/:id/confirm', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    const client = await pool.connect();
    try {
        const paymentId = req.params.id;
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            res.status(400).json({ error: 'Missing Razorpay confirmation fields' });
            return;
        }

        // 1. Verify the signature BEFORE trusting anything.
        const ok = verifyCheckoutSignature(
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        );
        if (!ok) {
            res.status(400).json({ error: 'Invalid payment signature' });
            return;
        }

        await client.query('BEGIN');

        // 2. Lock the row so the webhook and this handler can't double-post.
        const txRes = await client.query(
            `SELECT * FROM transactions WHERE id = $1 AND gateway_order_id = $2 FOR UPDATE`,
            [paymentId, razorpay_order_id]
        );

        if (txRes.rows.length === 0) {
            await client.query('ROLLBACK');
            res.status(404).json({ error: 'Payment record not found' });
            return;
        }

        const tx = txRes.rows[0];

        // 3. Idempotency guard: if the webhook already finalized it, just return success.
        if (tx.status === 'POSTED') {
            await client.query('ROLLBACK');
            res.json({ status: 'Paid', transaction_id: tx.id, already_confirmed: true });
            return;
        }

        // 4. Finalize.
        const updated = await client.query(
            `UPDATE transactions
                SET status = 'POSTED',
                    ledger_posted = TRUE,
                    gateway_payment_id = $1::text,
                    utr = $1::text
              WHERE id = $2
              RETURNING *`,
            [razorpay_payment_id, paymentId]
        );

        await client.query('COMMIT');

        res.json({
            status: 'Paid',
            transaction_id: updated.rows[0].id,
            data: updated.rows[0],
        });
    } catch (err: any) {
        await client.query('ROLLBACK');
        console.error('[PAY-04 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to confirm payment' });
    } finally {
        client.release();
    }
});

export default router;
