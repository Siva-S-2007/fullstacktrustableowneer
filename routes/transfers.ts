import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

async function requireTransferOwner(req: AuthRequest, res: Response, transferId: any): Promise<boolean> {
    if (req.user!.role === 'ADMIN') return true;
    if (req.user!.role !== 'OWNER') { res.status(403).json({ error: 'Owner access required' }); return false; }
    const check = await pool.query(
        `SELECT 1 FROM subscriber_transfers st JOIN schemes s ON st.scheme_id = s.id WHERE st.id = $1 AND s.owner_id = $2`,
        [String(transferId), req.user!.id]
    );
    if (check.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return false; }
    return true;
}

// GET /api/transfers?schemeId=&status=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId, status, limit = '100', offset = '0' } = req.query as Record<string, string>;
        const role = req.user!.role;
        const userId = req.user!.id;

        let query = `
            SELECT st.*,
                   p1.full_name as transferor_name,
                   p2.full_name as transferee_name,
                   se.ticket_number
            FROM subscriber_transfers st
            LEFT JOIN profiles p1 ON st.transferor_id = p1.id
            LEFT JOIN profiles p2 ON st.transferee_id = p2.id
            LEFT JOIN scheme_enrollments se ON st.enrollment_id = se.id
            LEFT JOIN schemes s ON st.scheme_id = s.id
            WHERE 1=1
        `;
        const params: any[] = [];
        let idx = 1;

        if (role === 'SUBSCRIBER') {
            query += ` AND (st.transferor_id = $${idx} OR st.transferee_id = $${idx})`;
            params.push(userId); idx++;
        } else if (role === 'OWNER') {
            query += ` AND s.owner_id = $${idx++}`;
            params.push(userId);
        }

        if (schemeId) { query += ` AND st.scheme_id = $${idx++}`; params.push(schemeId); }
        if (status)   { query += ` AND st.status = $${idx++}`;    params.push(status); }

        query += ` ORDER BY st.requested_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(Math.min(parseInt(limit) || 100, 500), parseInt(offset) || 0);

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch transfers' });
    }
});

// POST /api/transfers — Initiate transfer (transferor must be the caller or OWNER/ADMIN of scheme)
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id, enrollment_id, transferor_id, transferee_id } = req.body;
        if (!scheme_id || !enrollment_id || !transferor_id || !transferee_id) {
            res.status(400).json({ error: 'scheme_id, enrollment_id, transferor_id, and transferee_id are required' }); return;
        }

        const role = req.user!.role;
        if (role === 'SUBSCRIBER') {
            // Subscriber can only initiate for their own enrollment
            if (transferor_id !== req.user!.id) {
                res.status(403).json({ error: 'Subscribers can only initiate transfers for their own ticket' }); return;
            }
            const enrollCheck = await pool.query(
                'SELECT 1 FROM scheme_enrollments WHERE id = $1 AND subscriber_id = $2 AND status = $3',
                [enrollment_id, req.user!.id, 'ACTIVE']
            );
            if (enrollCheck.rows.length === 0) {
                res.status(403).json({ error: 'Enrollment not found or not active' }); return;
            }
        } else if (role === 'OWNER') {
            const ownerCheck = await pool.query('SELECT 1 FROM schemes WHERE id = $1 AND owner_id = $2', [scheme_id, req.user!.id]);
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }
        // ADMIN: no restrictions

        const result = await pool.query(
            `INSERT INTO subscriber_transfers (scheme_id, enrollment_id, transferor_id, transferee_id, status)
             VALUES ($1,$2,$3,$4,'REQUESTED') RETURNING *`,
            [scheme_id, enrollment_id, transferor_id, transferee_id]
        );
        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to initiate transfer' });
    }
});

// GET /api/transfers/:id
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT st.*,
                    p1.full_name as transferor_name, p1.phone as transferor_phone,
                    p2.full_name as transferee_name, p2.phone as transferee_phone,
                    se.ticket_number, se.status as enrollment_status,
                    s.name as scheme_name, s.chit_value
             FROM subscriber_transfers st
             LEFT JOIN profiles p1 ON st.transferor_id = p1.id
             LEFT JOIN profiles p2 ON st.transferee_id = p2.id
             LEFT JOIN scheme_enrollments se ON st.enrollment_id = se.id
             LEFT JOIN schemes s ON st.scheme_id = s.id
             WHERE st.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Transfer not found' }); return; }

        const t = result.rows[0];
        const role = req.user!.role;
        if (role === 'SUBSCRIBER' && t.transferor_id !== req.user!.id && t.transferee_id !== req.user!.id) {
            res.status(403).json({ error: 'Unauthorized' }); return;
        }
        res.json(t);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch transfer' });
    }
});

// PATCH /api/transfers/:id/approve — OWNER/ADMIN only
router.patch('/:id/approve', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (!await requireTransferOwner(req, res, req.params.id)) return;

        const { decision, rejection_reason } = req.body as { decision: 'APPROVE' | 'REJECT'; rejection_reason?: string };

        if (!['APPROVE', 'REJECT'].includes(decision)) {
            res.status(400).json({ error: 'decision must be APPROVE or REJECT' }); return;
        }
        if (decision === 'REJECT' && !rejection_reason) {
            res.status(400).json({ error: 'rejection_reason required when rejecting' }); return;
        }

        const current = await pool.query('SELECT status FROM subscriber_transfers WHERE id = $1', [req.params.id]);
        if (current.rows.length === 0) { res.status(404).json({ error: 'Transfer not found' }); return; }
        if (current.rows[0].status !== 'REQUESTED') {
            res.status(400).json({ error: `Cannot approve/reject a transfer in '${current.rows[0].status}' status` }); return;
        }

        const newStatus = decision === 'APPROVE' ? 'KYC_PENDING' : 'REJECTED';
        const result = await pool.query(
            `UPDATE subscriber_transfers SET status = $1, rejection_reason = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
            [newStatus, rejection_reason || null, req.params.id]
        );
        res.json({ data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to process transfer decision' });
    }
});

// PUT /api/transfers/:id — OWNER/ADMIN only
const TRANSFER_UPDATABLE = new Set(['status', 'rejection_reason', 'deed_url', 'completed_at']);
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (!await requireTransferOwner(req, res, req.params.id)) return;

        const fields = req.body;
        const keys = Object.keys(fields).filter(k => TRANSFER_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }
        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);
        const result = await pool.query(
            `UPDATE subscriber_transfers SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Transfer not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update transfer' });
    }
});

// POST /api/transfers/:id/complete — OWNER/ADMIN only
router.post('/:id/complete', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!await requireTransferOwner(req, res, req.params.id)) return;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const transfer = (await client.query('SELECT * FROM subscriber_transfers WHERE id = $1', [req.params.id])).rows[0];
        if (!transfer) { res.status(404).json({ error: 'Transfer not found' }); await client.query('ROLLBACK'); return; }

        // Mark original enrollment TRANSFERRED and get ticket number in one UPDATE
        const origEnrollment = (await client.query(
            `UPDATE scheme_enrollments SET status = 'TRANSFERRED' WHERE id = $1 RETURNING ticket_number`,
            [transfer.enrollment_id]
        )).rows[0];

        const newEnrollment = (await client.query(
            `INSERT INTO scheme_enrollments (scheme_id, subscriber_id, ticket_number, enrollment_type, status)
             VALUES ($1, $2, $3, 'ONLINE', 'ACTIVE') RETURNING *`,
            [transfer.scheme_id, transfer.transferee_id, origEnrollment.ticket_number]
        )).rows[0];

        // Generate installment schedules for the new enrollment
        const scheme = (await client.query(
            'SELECT monthly_due, duration_months, start_date FROM schemes WHERE id = $1',
            [transfer.scheme_id]
        )).rows[0];
        if (scheme) {
            const startDate = scheme.start_date ? new Date(scheme.start_date) : new Date();
            for (let i = 1; i <= scheme.duration_months; i++) {
                const dueDate = new Date(startDate);
                dueDate.setMonth(dueDate.getMonth() + (i - 1));
                await client.query(
                    `INSERT INTO installment_schedules (enrollment_id, scheme_id, installment_number, due_date, amount, status)
                     VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
                    [newEnrollment.id, transfer.scheme_id, i, dueDate.toISOString().split('T')[0], scheme.monthly_due]
                );
            }
        }

        await client.query(
            `UPDATE subscriber_transfers SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW() WHERE id = $1`,
            [req.params.id]
        );

        await client.query('COMMIT');
        res.json({ transfer: { ...transfer, status: 'COMPLETED' }, new_enrollment: newEnrollment });
    } catch (err: any) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Failed to complete transfer' });
    } finally {
        client.release();
    }
});

// GET /api/transfers/:id/document — TRF-06
router.get('/:id/document', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT st.*,
                    p1.full_name as transferor_name, p1.phone as transferor_phone,
                    p2.full_name as transferee_name, p2.phone as transferee_phone,
                    se.ticket_number,
                    s.name as scheme_name, s.chit_value
             FROM subscriber_transfers st
             LEFT JOIN profiles p1 ON st.transferor_id = p1.id
             LEFT JOIN profiles p2 ON st.transferee_id = p2.id
             LEFT JOIN scheme_enrollments se ON st.enrollment_id = se.id
             LEFT JOIN schemes s ON st.scheme_id = s.id
             WHERE st.id = $1`,
            [req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Transfer not found' }); return; }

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
  <h2>TRANSFER DEED</h2>
  <p style="font-size:12px;margin:4px 0">Issued under Section 24, Chit Funds Act 1982 | Document ID: ${d.id}</p>
</div>
<h3>Scheme Details</h3>
<table>
  <tr><td>Scheme Name</td><td>${d.scheme_name || '—'}</td></tr>
  <tr><td>Ticket Number</td><td>${d.ticket_number || '—'}</td></tr>
  <tr><td>Chit Value</td><td>${cur(d.chit_value)}</td></tr>
</table>
<h3>Transferor (Current Ticket Holder)</h3>
<table>
  <tr><td>Full Name</td><td>${d.transferor_name || '—'}</td></tr>
  <tr><td>Phone</td><td>${d.transferor_phone || '—'}</td></tr>
</table>
<h3>Transferee (Incoming Subscriber)</h3>
<table>
  <tr><td>Full Name</td><td>${d.transferee_name || '—'}</td></tr>
  <tr><td>Phone</td><td>${d.transferee_phone || '—'}</td></tr>
</table>
<h3>Transfer Details</h3>
<table>
  <tr><td>Transfer ID</td><td>${d.id}</td></tr>
  <tr><td>Status</td><td>${d.status}</td></tr>
  <tr><td>Requested On</td><td>${fmt(d.requested_at)}</td></tr>
  <tr><td>Effective Date</td><td>${d.completed_at ? fmt(d.completed_at) : 'Pending completion'}</td></tr>
  <tr><td>Registrar Filing Deadline</td><td>Within prescribed period (Chit Funds Act Sec 24)</td></tr>
</table>
<div class="legal">
  <strong>Obligations:</strong> The transferee hereby accepts the ticket and assumes all future monthly obligations
  of the transferor from the effective date of this transfer. Any pending instalments due on or before the
  effective date remain the liability of the transferor unless separately agreed in writing.
  This deed must be recorded with the Registrar of Chit Funds within the period prescribed under the Act.
</div>
<div class="sigs">
  <div class="sig">Transferor Signature</div>
  <div class="sig">Transferee Signature</div>
  <div class="sig">Foreman / Witness</div>
</div>
</body></html>`;

        res.json({ document_html, transfer_id: d.id, status: d.status });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to generate transfer document' });
    }
});

// POST /api/transfers/:id/sign — TRF-07: mock Aadhaar OTP e-sign
router.post('/:id/sign', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { otp_code } = req.body;
        if (!otp_code || !/^\d{6}$/.test(String(otp_code))) {
            res.status(400).json({ error: 'otp_code must be a 6-digit number' }); return;
        }
        console.warn('[TRF-07] Mock e-sign — real Aadhaar eSign not wired (post-MVP)');

        const esignRef = 'MOCK-' + req.params.id;
        const transfer = await pool.query(
            `UPDATE subscriber_transfers SET status = 'SIGNED', esign_ref = $1, signed_at = NOW(), updated_at = NOW()
              WHERE id = $2 RETURNING id`,
            [esignRef, req.params.id]
        );
        if (transfer.rows.length === 0) { res.status(404).json({ error: 'Transfer not found' }); return; }

        const doc = await pool.query(
            `INSERT INTO documents (entity_id, entity_type, document_type, esigned_by, signed_at)
             VALUES ($1, 'TRANSFER', 'TRANSFER_DEED', $2, NOW()) RETURNING id`,
            [req.params.id, req.user!.id]
        );
        res.json({ signed: true, esign_ref: esignRef, document_id: doc.rows[0].id });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to sign transfer document' });
    }
});

export default router;
