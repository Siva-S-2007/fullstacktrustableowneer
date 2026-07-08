import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// ── helpers ──────────────────────────────────────────────────────────────────

function requireOwner(req: AuthRequest, res: Response): boolean {
    if (req.user?.role !== 'OWNER') {
        res.status(403).json({ error: 'Owner access required' });
        return false;
    }
    return true;
}

// ── SET-01  GET /api/settings/business ───────────────────────────────────────
router.get('/business', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    if (!requireOwner(req, res)) return;
    try {
        const result = await pool.query(
            `SELECT auction_frequency, discount_min, discount_max, late_fee, grace_period,
                    security_req, guarantor_req, default_status_period, monthly_auction_date
               FROM owner_settings
              WHERE profile_id = $1`,
            [req.user!.id]
        );

        if (result.rows.length === 0) {
            // Return defaults if the owner hasn't saved settings yet.
            res.json({
                data: {
                    auction_frequency: 'MONTHLY',
                    discount_min: 0,
                    discount_max: 30,
                    late_fee: 2,
                    grace_period: 7,
                    security_req: true,
                    guarantor_req: false,
                    default_status_period: 90,
                    monthly_auction_date: 1,
                },
            });
            return;
        }

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        console.error('[SET-01 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch business settings' });
    }
});

// ── SET-02  PATCH /api/settings/business ─────────────────────────────────────
router.patch('/business', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    if (!requireOwner(req, res)) return;
    try {
        const {
            auction_frequency,
            discount_min,
            discount_max,
            late_fee,
            grace_period,
            security_req,
            guarantor_req,
            default_status_period,
            monthly_auction_date,
        } = req.body;

        const result = await pool.query(
            `INSERT INTO owner_settings
                (profile_id, auction_frequency, discount_min, discount_max, late_fee, grace_period,
                 security_req, guarantor_req, default_status_period, monthly_auction_date)
             VALUES ($1,
                 COALESCE($2, 'MONTHLY'), COALESCE($3, 0), COALESCE($4, 30), COALESCE($5, 2),
                 COALESCE($6, 7), COALESCE($7, TRUE), COALESCE($8, FALSE),
                 COALESCE($9, 90), COALESCE($10, 1))
             ON CONFLICT (profile_id) DO UPDATE SET
                 auction_frequency     = COALESCE($2, owner_settings.auction_frequency),
                 discount_min          = COALESCE($3, owner_settings.discount_min),
                 discount_max          = COALESCE($4, owner_settings.discount_max),
                 late_fee              = COALESCE($5, owner_settings.late_fee),
                 grace_period          = COALESCE($6, owner_settings.grace_period),
                 security_req          = COALESCE($7, owner_settings.security_req),
                 guarantor_req         = COALESCE($8, owner_settings.guarantor_req),
                 default_status_period = COALESCE($9, owner_settings.default_status_period),
                 monthly_auction_date  = COALESCE($10, owner_settings.monthly_auction_date),
                 updated_at            = NOW()
             RETURNING auction_frequency, discount_min, discount_max, late_fee, grace_period,
                       security_req, guarantor_req, default_status_period, monthly_auction_date`,
            [
                req.user!.id,
                auction_frequency ?? null,
                discount_min ?? null,
                discount_max ?? null,
                late_fee ?? null,
                grace_period ?? null,
                security_req ?? null,
                guarantor_req ?? null,
                default_status_period ?? null,
                monthly_auction_date ?? null,
            ]
        );

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        console.error('[SET-02 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to update business settings' });
    }
});

// ── SET-03  GET /api/settings/account ────────────────────────────────────────
router.get('/account', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const result = await pool.query(
            `SELECT email, two_fa_enabled, linked_devices
               FROM profiles
              WHERE id = $1`,
            [req.user!.id]
        );

        if (result.rows.length === 0) {
            res.status(404).json({ error: 'Profile not found' });
            return;
        }

        const row = result.rows[0];
        res.json({
            data: {
                email: row.email,
                two_fa_enabled: row.two_fa_enabled ?? false,
                linked_devices: row.linked_devices ?? [],
            },
        });
    } catch (err: any) {
        console.error('[SET-03 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch account settings' });
    }
});

// ── SET-04  PATCH /api/settings/account ──────────────────────────────────────
router.patch('/account', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { email, two_fa_enabled } = req.body;

        // Build a minimal dynamic update so we only touch provided fields.
        const fields: string[] = [];
        const params: any[] = [req.user!.id];

        if (email !== undefined) {
            params.push(email);
            fields.push(`email = $${params.length}`);
        }
        if (two_fa_enabled !== undefined) {
            params.push(two_fa_enabled);
            fields.push(`two_fa_enabled = $${params.length}`);
        }

        if (fields.length === 0) {
            res.status(400).json({ error: 'No updatable fields provided' });
            return;
        }

        fields.push('updated_at = NOW()');

        const result = await pool.query(
            `UPDATE profiles SET ${fields.join(', ')} WHERE id = $1 RETURNING email, two_fa_enabled`,
            params
        );

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        console.error('[SET-04 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to update account settings' });
    }
});

// ── SET-05  DELETE /api/settings/devices/:device_id ──────────────────────────
// Devices are stored as a JSONB array in profiles.linked_devices.
// Each entry: { id, name, type, last_seen, added_at }
router.delete('/devices/:device_id', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { device_id } = req.params;

        // Verify the device exists in the user's linked_devices array first.
        const profile = await pool.query(
            `SELECT linked_devices FROM profiles WHERE id = $1`,
            [req.user!.id]
        );
        const devices: any[] = profile.rows[0]?.linked_devices ?? [];
        if (!devices.find((d: any) => d.id === device_id)) {
            res.status(404).json({ error: 'Device not found' });
            return;
        }

        // Remove the matching device from the array using jsonb_agg + filter.
        await pool.query(
            `UPDATE profiles
                SET linked_devices = COALESCE(
                    (SELECT jsonb_agg(elem)
                       FROM jsonb_array_elements(linked_devices) AS elem
                      WHERE elem->>'id' != $2),
                    '[]'::jsonb
                ),
                updated_at = NOW()
              WHERE id = $1`,
            [req.user!.id, device_id]
        );

        res.json({ success: true, message: 'Device removed' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to remove device' });
    }
});

// ── SET-06  GET /api/billing  +  PATCH /api/billing ─────────────────────────
// Mounted at /api/billing via server.ts; exported from this file for convenience.
export const billingRouter = Router();

const PLAN_PRICES: Record<string, number> = {
    FREE: 0,
    BASIC: 999,
    PROFESSIONAL: 2999,
    ENTERPRISE: 7999,
};

billingRouter.get('/', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    if (!requireOwner(req, res)) return;
    try {
        const result = await pool.query(
            `SELECT plan, status, price, billing_cycle, started_at, next_billing_date,
                    payment_method_type, payment_method_last4
               FROM owner_billing WHERE profile_id = $1`,
            [req.user!.id]
        );

        if (result.rows.length === 0) {
            // New owner — return FREE defaults (no row yet).
            res.json({
                data: {
                    plan: 'FREE', status: 'ACTIVE', price: 0,
                    billing_cycle: null, next_billing_date: null, payment_method: null,
                },
            });
            return;
        }

        const b = result.rows[0];
        res.json({
            data: {
                plan: b.plan,
                status: b.status,
                price: parseFloat(b.price),
                billing_cycle: b.billing_cycle,
                started_at: b.started_at,
                next_billing_date: b.next_billing_date,
                payment_method: b.payment_method_type
                    ? { type: b.payment_method_type, last4: b.payment_method_last4 }
                    : null,
            },
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch billing info' });
    }
});

// PATCH /api/billing — upgrade or downgrade plan
billingRouter.patch('/', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    if (!requireOwner(req, res)) return;
    try {
        const { plan, billing_cycle, payment_method_type, payment_method_last4 } = req.body;

        if (!plan || !PLAN_PRICES.hasOwnProperty(plan)) {
            res.status(400).json({ error: `Invalid plan. Must be one of: ${Object.keys(PLAN_PRICES).join(', ')}` });
            return;
        }

        const price = PLAN_PRICES[plan];
        const nextBillingDate = plan === 'FREE' ? null : new Date(
            Date.now() + (billing_cycle === 'ANNUAL' ? 365 : 30) * 24 * 60 * 60 * 1000
        );

        const result = await pool.query(
            `INSERT INTO owner_billing
                (profile_id, plan, price, billing_cycle, next_billing_date, payment_method_type, payment_method_last4)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (profile_id) DO UPDATE SET
                plan = $2, price = $3,
                billing_cycle = COALESCE($4, owner_billing.billing_cycle),
                next_billing_date = $5,
                payment_method_type = COALESCE($6, owner_billing.payment_method_type),
                payment_method_last4 = COALESCE($7, owner_billing.payment_method_last4),
                updated_at = NOW()
             RETURNING plan, status, price, billing_cycle, next_billing_date,
                       payment_method_type, payment_method_last4`,
            [
                req.user!.id, plan, price,
                billing_cycle || 'MONTHLY', nextBillingDate,
                payment_method_type || null, payment_method_last4 || null,
            ]
        );

        const b = result.rows[0];
        res.json({
            data: {
                plan: b.plan, status: b.status, price: parseFloat(b.price),
                billing_cycle: b.billing_cycle, next_billing_date: b.next_billing_date,
                payment_method: b.payment_method_type
                    ? { type: b.payment_method_type, last4: b.payment_method_last4 }
                    : null,
            },
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update billing plan' });
    }
});

// ── SET-07  GET /api/settings/integrations ───────────────────────────────────
router.get('/integrations', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    if (!requireOwner(req, res)) return;
    try {
        const result = await pool.query(
            `SELECT razorpay_key_id, razorpay_status, bank_account_name, bank_ifsc, bank_status
               FROM integrations
              WHERE profile_id = $1`,
            [req.user!.id]
        );

        if (result.rows.length === 0) {
            res.json({
                data: {
                    razorpay: { key_id: null, status: 'NOT_CONNECTED' },
                    bank: { account_name: null, ifsc: null, status: 'NOT_CONNECTED' },
                },
            });
            return;
        }

        const row = result.rows[0];
        res.json({
            data: {
                razorpay: { key_id: row.razorpay_key_id, status: row.razorpay_status },
                bank: {
                    account_name: row.bank_account_name,
                    ifsc: row.bank_ifsc,
                    status: row.bank_status,
                },
            },
        });
    } catch (err: any) {
        console.error('[SET-07 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to fetch integrations' });
    }
});

// ── SET-08  PATCH /api/settings/integrations ─────────────────────────────────
router.patch('/integrations', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
    if (!requireOwner(req, res)) return;
    try {
        const { razorpay_key_id, razorpay_status, bank_account_name, bank_ifsc, bank_status } = req.body;

        const result = await pool.query(
            `INSERT INTO integrations (profile_id, razorpay_key_id, razorpay_status, bank_account_name, bank_ifsc, bank_status)
             VALUES ($1,
                 COALESCE($2, NULL), COALESCE($3, 'NOT_CONNECTED'),
                 COALESCE($4, NULL), COALESCE($5, NULL), COALESCE($6, 'NOT_CONNECTED'))
             ON CONFLICT (profile_id) DO UPDATE SET
                 razorpay_key_id    = COALESCE($2, integrations.razorpay_key_id),
                 razorpay_status    = COALESCE($3, integrations.razorpay_status),
                 bank_account_name  = COALESCE($4, integrations.bank_account_name),
                 bank_ifsc          = COALESCE($5, integrations.bank_ifsc),
                 bank_status        = COALESCE($6, integrations.bank_status),
                 updated_at         = NOW()
             RETURNING razorpay_key_id, razorpay_status, bank_account_name, bank_ifsc, bank_status`,
            [
                req.user!.id,
                razorpay_key_id ?? null,
                razorpay_status ?? null,
                bank_account_name ?? null,
                bank_ifsc ?? null,
                bank_status ?? null,
            ]
        );

        const row = result.rows[0];
        res.json({
            data: {
                razorpay: { key_id: row.razorpay_key_id, status: row.razorpay_status },
                bank: {
                    account_name: row.bank_account_name,
                    ifsc: row.bank_ifsc,
                    status: row.bank_status,
                },
            },
        });
    } catch (err: any) {
        console.error('[SET-08 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to update integrations' });
    }
});

export default router;
