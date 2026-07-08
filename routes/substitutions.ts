import { sendMockNotification } from '../services/notification';
import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

async function requireSchemeOwner(req: AuthRequest, res: Response, schemeId: any): Promise<boolean> {
    if (req.user!.role === 'ADMIN') return true;
    if (req.user!.role !== 'OWNER') {
        res.status(403).json({ error: 'Owner access required' });
        return false;
    }
    const check = await pool.query('SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2', [String(schemeId), req.user!.id]);
    if (check.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return false; }
    return true;
}

async function requireSubstitutionOwner(req: AuthRequest, res: Response, substitutionId: any): Promise<boolean> {
    if (req.user!.role === 'ADMIN') return true;
    if (req.user!.role !== 'OWNER') { res.status(403).json({ error: 'Owner access required' }); return false; }
    const check = await pool.query(
        `SELECT 1 FROM subscriber_substitutions ss JOIN schemes s ON ss.scheme_id = s.id WHERE ss.id = $1 AND s.owner_id = $2`,
        [String(substitutionId), req.user!.id]
    );
    if (check.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return false; }
    return true;
}

// GET /api/substitutions?schemeId=&status=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, status, limit = '100', offset = '0' } = req.query as Record<string, string>;
        const role = req.user!.role;
        const userId = req.user!.id;

        let query = `
            SELECT ss.*,
                   p1.full_name as original_subscriber_name,
                   p2.full_name as new_subscriber_name,
                   dn.cure_deadline, dn.notice_date
            FROM subscriber_substitutions ss
            LEFT JOIN profiles p1 ON ss.original_subscriber_id = p1.id
            LEFT JOIN profiles p2 ON ss.new_subscriber_id = p2.id
            LEFT JOIN default_notices dn ON ss.default_notice_id = dn.id
            LEFT JOIN schemes s ON ss.scheme_id = s.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (role === 'SUBSCRIBER') {
            query += ` AND ss.original_subscriber_id = $${idx++}`;
            params.push(userId);
        } else if (role === 'OWNER') {
            query += ` AND s.owner_id = $${idx++}`;
            params.push(userId);
        }

        if (schemeId) { query += ` AND ss.scheme_id = $${idx++}`; params.push(schemeId); }
        if (status)   { query += ` AND ss.status = $${idx++}`;   params.push(status); }

        query += ` ORDER BY ss.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(Math.min(parseInt(limit) || 100, 500), parseInt(offset) || 0);

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch substitutions' });
    }
});

// POST /api/substitutions — OWNER/ADMIN only
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id, default_notice_id, original_enrollment_id, original_subscriber_id } = req.body;

        if (!await requireSchemeOwner(req, res, scheme_id)) return;

        const noticeRes = await pool.query('SELECT * FROM default_notices WHERE id = $1', [default_notice_id]);
        const notice = noticeRes.rows[0];
        if (!notice) { res.status(404).json({ success: false, error: 'Default notice not found' }); return; }

        if (new Date() < new Date(notice.cure_deadline)) {
            res.status(403).json({ success: false, error: 'Cannot substitute before cure period ends' }); return;
        }

        const result = await pool.query(
            `INSERT INTO subscriber_substitutions (scheme_id, default_notice_id, original_enrollment_id, original_subscriber_id, notice_period_ends_at, status)
             VALUES ($1,$2,$3,$4,$5,'NEW_KYC_PENDING') RETURNING *`,
            [scheme_id, default_notice_id, original_enrollment_id, original_subscriber_id, notice.cure_deadline]
        );

        await pool.query('UPDATE default_notices SET status = $1 WHERE id = $2', ['SUBSTITUTION_INITIATED', default_notice_id]);
        await sendMockNotification(result.rows[0].original_subscriber_id, 'SUBSTITUTION', 'Substitution initiated successfully');

        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to initiate substitution' });
    }
});

// GET /api/substitutions/:id
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT ss.*,
                    p1.full_name as original_subscriber_name, p1.phone as original_subscriber_phone,
                    p2.full_name as new_subscriber_name,
                    dn.cure_deadline, dn.notice_date, dn.status as notice_status,
                    s.name as scheme_name, s.chit_value
             FROM subscriber_substitutions ss
             LEFT JOIN profiles p1 ON ss.original_subscriber_id = p1.id
             LEFT JOIN profiles p2 ON ss.new_subscriber_id = p2.id
             LEFT JOIN default_notices dn ON ss.default_notice_id = dn.id
             LEFT JOIN schemes s ON ss.scheme_id = s.id
             WHERE ss.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }

        const sub = result.rows[0];
        const role = req.user!.role;
        if (role === 'SUBSCRIBER' && sub.original_subscriber_id !== req.user!.id) {
            res.status(403).json({ error: 'Unauthorized' }); return;
        }
        res.json(sub);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch substitution' });
    }
});

// PATCH /api/substitutions/:id/approve — OWNER/ADMIN only
router.patch('/:id/approve', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (!await requireSubstitutionOwner(req, res, req.params.id)) return;

        const { decision, cancellation_reason } = req.body as { decision: 'APPROVE' | 'CANCEL'; cancellation_reason?: string };

        if (!['APPROVE', 'CANCEL'].includes(decision)) {
            res.status(400).json({ error: 'decision must be APPROVE or CANCEL' }); return;
        }
        if (decision === 'CANCEL' && !cancellation_reason) {
            res.status(400).json({ error: 'cancellation_reason required when cancelling' }); return;
        }

        const current = await pool.query('SELECT status FROM subscriber_substitutions WHERE id = $1', [req.params.id]);
        if (current.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }

        if (decision === 'CANCEL') {
            const result = await pool.query(
                `UPDATE subscriber_substitutions SET status = 'CANCELLED', cancellation_reason = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
                [cancellation_reason, req.params.id]
            );
            res.json({ data: result.rows[0] }); return;
        }

        const advanceMap: Record<string, string> = {
            'NOTICE_PERIOD': 'NEW_KYC_PENDING',
            'NEW_KYC_PENDING': 'ARREARS_PENDING',
            'ARREARS_PENDING': 'DEED_SIGNED',
            'DEED_SIGNED': 'FILED_WITH_REGISTRAR',
        };
        const nextStatus = advanceMap[current.rows[0].status];
        if (!nextStatus) {
            res.status(400).json({ error: `Cannot advance substitution from '${current.rows[0].status}' status` }); return;
        }

        const result = await pool.query(
            `UPDATE subscriber_substitutions SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
            [nextStatus, req.params.id]
        );
        res.json({ data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to process substitution decision' });
    }
});

// PUT /api/substitutions/:id
const SUBSTITUTION_UPDATABLE = new Set(['status', 'cancellation_reason', 'new_subscriber_id', 'deed_url', 'completed_at']);
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (!await requireSubstitutionOwner(req, res, req.params.id)) return;

        const fields = req.body;
        const keys = Object.keys(fields).filter(k => SUBSTITUTION_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }
        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);
        const result = await pool.query(
            `UPDATE subscriber_substitutions SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update substitution' });
    }
});

// POST /api/substitutions/:id/complete — OWNER/ADMIN only
router.post('/:id/complete', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!await requireSubstitutionOwner(req, res, req.params.id)) return;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { new_subscriber_id, refund_amount } = req.body;

        const sub = (await client.query('SELECT * FROM subscriber_substitutions WHERE id = $1', [req.params.id])).rows[0];
        if (!sub) { res.status(404).json({ error: 'Substitution not found' }); await client.query('ROLLBACK'); return; }

        // Mark original enrollment as SUBSTITUTED and get ticket number + scheme details in one query
        const origEnrollment = (await client.query(
            `UPDATE scheme_enrollments SET status = 'SUBSTITUTED' WHERE id = $1
             RETURNING ticket_number, scheme_id`,
            [sub.original_enrollment_id]
        )).rows[0];

        const newEnrollment = (await client.query(
            `INSERT INTO scheme_enrollments (scheme_id, subscriber_id, ticket_number, enrollment_type, status)
             VALUES ($1, $2, $3, 'ONLINE', 'ACTIVE') RETURNING *`,
            [sub.scheme_id, new_subscriber_id, origEnrollment.ticket_number]
        )).rows[0];

        // Generate installment schedules for the new enrollment
        const scheme = (await client.query(
            'SELECT monthly_due, duration_months, start_date FROM schemes WHERE id = $1',
            [sub.scheme_id]
        )).rows[0];
        if (scheme) {
            const startDate = scheme.start_date ? new Date(scheme.start_date) : new Date();
            for (let i = 1; i <= scheme.duration_months; i++) {
                const dueDate = new Date(startDate);
                dueDate.setMonth(dueDate.getMonth() + (i - 1));
                await client.query(
                    `INSERT INTO installment_schedules (enrollment_id, scheme_id, installment_number, due_date, amount, status)
                     VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
                    [newEnrollment.id, sub.scheme_id, i, dueDate.toISOString().split('T')[0], scheme.monthly_due]
                );
            }
        }

        await client.query(
            `UPDATE subscriber_substitutions SET
                new_subscriber_id = $2, new_enrollment_id = $3,
                refund_to_original = $4, status = 'COMPLETED', completed_at = NOW(), updated_at = NOW()
             WHERE id = $1`,
            [req.params.id, new_subscriber_id, newEnrollment.id, refund_amount || 0]
        );

        await client.query('COMMIT');
        res.json({ message: 'Substitution completed', new_enrollment: newEnrollment });
    } catch (err: any) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Failed to complete substitution' });
    } finally {
        client.release();
    }
});

// PATCH /api/substitutions/:id/assign-existing — SUBS-05: OWNER/ADMIN only
router.patch('/:id/assign-existing', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (!await requireSubstitutionOwner(req, res, req.params.id)) return;

        const { new_subscriber_id } = req.body;
        if (!new_subscriber_id) { res.status(400).json({ error: 'new_subscriber_id is required' }); return; }

        const profile = await pool.query('SELECT id FROM profiles WHERE id = $1', [new_subscriber_id]);
        if (profile.rows.length === 0) { res.status(404).json({ error: 'Subscriber not found' }); return; }

        const result = await pool.query(
            `UPDATE subscriber_substitutions SET new_subscriber_id = $1, status = 'ARREARS_PENDING', updated_at = NOW() WHERE id = $2 RETURNING *`,
            [new_subscriber_id, req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }
        res.json({ data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to assign subscriber' });
    }
});

// POST /api/substitutions/:id/add-new — SUBS-06: OWNER/ADMIN only
router.post('/:id/add-new', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (!await requireSubstitutionOwner(req, res, req.params.id)) return;

        const { new_subscriber_id } = req.body;
        if (!new_subscriber_id) { res.status(400).json({ error: 'new_subscriber_id is required' }); return; }

        const profile = await pool.query('SELECT id FROM profiles WHERE id = $1', [new_subscriber_id]);
        if (profile.rows.length === 0) { res.status(404).json({ error: 'Subscriber not found' }); return; }

        const result = await pool.query(
            `UPDATE subscriber_substitutions SET new_subscriber_id = $1, status = 'NEW_KYC_PENDING', updated_at = NOW() WHERE id = $2 RETURNING *`,
            [new_subscriber_id, req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }
        res.json({ data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to add new subscriber' });
    }
});

// GET /api/substitutions/:id/document — SUBS-07
router.get('/:id/document', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT ss.*,
                    p1.full_name as original_subscriber_name, p1.phone as original_subscriber_phone,
                    p2.full_name as new_subscriber_name,
                    s.name as scheme_name, s.chit_value,
                    se.ticket_number,
                    dn.notice_date, dn.cure_deadline, dn.arrears_amount
             FROM subscriber_substitutions ss
             LEFT JOIN profiles p1 ON ss.original_subscriber_id = p1.id
             LEFT JOIN profiles p2 ON ss.new_subscriber_id = p2.id
             LEFT JOIN schemes s ON ss.scheme_id = s.id
             LEFT JOIN scheme_enrollments se ON ss.original_enrollment_id = se.id
             LEFT JOIN default_notices dn ON ss.default_notice_id = dn.id
             WHERE ss.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }

        const d = result.rows[0];
        const fmt = (v: any) => v ? new Date(v).toLocaleDateString('en-IN') : '—';
        const cur = (v: any) => v != null ? `₹${Number(v).toLocaleString('en-IN')}` : '—';

        const document_html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  body{font-family:Arial,sans-serif;max-width:800px;margin:40px auto;padding:20px;color:#1a1a2e}
  .hdr{text-align:center;border-bottom:3px solid #1a1a2e;padding-bottom:18px;margin-bottom:28px}
  .hdr h1{font-size:22px;margin:0}
  .hdr h2{font-size:15px;font-weight:normal;color:#555;margin:4px 0}
  h3{font-size:13px;text-transform:uppercase;border-bottom:1px solid #ddd;padding-bottom:5px;color:#555}
  table{width:100%;border-collapse:collapse;margin:8px 0}
  td{padding:7px 12px;vertical-align:top}
  td:first-child{font-weight:bold;width:40%;color:#333}
  .legal{background:#f8f8f8;border-left:4px solid #1a1a2e;padding:12px 16px;font-size:13px;margin:24px 0}
  .sigs{margin-top:60px;display:flex;justify-content:space-between}
  .sig{text-align:center;width:180px;border-top:1px solid #333;padding-top:8px;font-size:12px}
</style></head><body>
<div class="hdr">
  <h1>TRUSTABLE CHIT FUND PLATFORM</h1>
  <h2>SUBSTITUTION ORDER</h2>
  <p style="font-size:12px;margin:4px 0">Issued under Section 32, Chit Funds Act 1982 | Document ID: ${d.id}</p>
</div>
<h3>Scheme Details</h3>
<table>
  <tr><td>Scheme Name</td><td>${d.scheme_name || '—'}</td></tr>
  <tr><td>Ticket Number</td><td>${d.ticket_number || '—'}</td></tr>
  <tr><td>Chit Value</td><td>${cur(d.chit_value)}</td></tr>
</table>
<h3>Defaulting Subscriber</h3>
<table>
  <tr><td>Full Name</td><td>${d.original_subscriber_name || '—'}</td></tr>
  <tr><td>Phone</td><td>${d.original_subscriber_phone || '—'}</td></tr>
  <tr><td>Arrears Amount</td><td>${cur(d.arrears_amount)}</td></tr>
  <tr><td>Default Notice Date</td><td>${fmt(d.notice_date)}</td></tr>
  <tr><td>Cure Deadline</td><td>${fmt(d.cure_deadline)}</td></tr>
</table>
<h3>Incoming Substitute</h3>
<table>
  <tr><td>Full Name</td><td>${d.new_subscriber_name || 'Not yet assigned'}</td></tr>
</table>
<h3>Order Details</h3>
<table>
  <tr><td>Substitution ID</td><td>${d.id}</td></tr>
  <tr><td>Status</td><td>${d.status}</td></tr>
  <tr><td>Effective Date</td><td>${d.completed_at ? fmt(d.completed_at) : 'Pending completion'}</td></tr>
  <tr><td>Registrar Filing Deadline</td><td>Within 14 days of substitution (TN Chit Funds Rules)</td></tr>
</table>
<div class="legal">
  <strong>Legal Basis:</strong> This Substitution Order is issued pursuant to Section 32 of the Chit Funds Act, 1982.
  The foreman must file a copy with the Registrar of Chit Funds within 14 days of the substitution taking effect.
  The substitute subscriber assumes all outstanding obligations of the defaulting subscriber from the effective date.
</div>
<div class="sigs">
  <div class="sig">Foreman Signature</div>
  <div class="sig">Substitute Subscriber</div>
  <div class="sig">Witness</div>
</div>
</body></html>`;

        res.json({ document_html, substitution_id: d.id, status: d.status });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to generate substitution document' });
    }
});

// POST /api/substitutions/:id/sign — SUBS-08: mock Aadhaar OTP e-sign
router.post('/:id/sign', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { otp_code } = req.body;
        if (!otp_code || !/^\d{6}$/.test(String(otp_code))) {
            res.status(400).json({ error: 'otp_code must be a 6-digit number' }); return;
        }
        console.warn('[SUBS-08] Mock e-sign — real Aadhaar eSign not wired (post-MVP)');

        const esignRef = 'MOCK-' + req.params.id;
        const sub = await pool.query(
            `UPDATE subscriber_substitutions SET status = 'SIGNED', esign_ref = $1, signed_at = NOW(), updated_at = NOW()
              WHERE id = $2 RETURNING id`,
            [esignRef, req.params.id]
        );
        if (sub.rows.length === 0) { res.status(404).json({ error: 'Substitution not found' }); return; }

        const doc = await pool.query(
            `INSERT INTO documents (entity_id, entity_type, document_type, esigned_by, signed_at)
             VALUES ($1, 'SUBSTITUTION', 'SUBSTITUTION_ORDER', $2, NOW()) RETURNING id`,
            [req.params.id, req.user!.id]
        );
        res.json({ signed: true, esign_ref: esignRef, document_id: doc.rows[0].id });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to sign substitution document' });
    }
});

export default router;
