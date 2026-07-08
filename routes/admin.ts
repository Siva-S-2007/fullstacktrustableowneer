import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { runComplianceReminders } from '../jobs/complianceReminders';
import { runOverdueCollections } from '../jobs/overdueCollections';

const router = Router();

function requireAdmin(req: AuthRequest, res: Response): boolean {
    if (req.user?.role !== 'ADMIN' && req.user?.role !== 'OWNER') {
        res.status(403).json({ error: 'Admin access required' });
        return false;
    }
    return true;
}

// GET /api/admin/pending-verifications
router.get('/pending-verifications', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        const result = await pool.query(
            `SELECT p.*, row_to_json(c) as companies,
                    (
                        SELECT COALESCE(json_agg(row_to_json(d)), '[]'::json)
                        FROM documents d
                        WHERE d.owner_id = p.id
                    ) as docs
             FROM profiles p
             LEFT JOIN companies c ON p.company_id = c.id
             WHERE p.verification_status IN ('SUBMITTED', 'PENDING')
             ORDER BY p.created_at DESC`
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch pending verifications' });
    }
});

// GET /api/admin/dashboard-stats
router.get('/dashboard-stats', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        const profilesResult = await pool.query('SELECT role, COUNT(*) as count FROM profiles GROUP BY role');
        const enrollmentsResult = await pool.query('SELECT COUNT(*) as count FROM scheme_enrollments');

        res.json({
            profilesByRole: profilesResult.rows,
            totalEnrollments: parseInt(enrollmentsResult.rows[0].count) || 0
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch dashboard stats' });
    }
});

// POST /api/admin/verify/:profileId
router.post('/verify/:profileId', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        const { status, rejection_reason } = req.body;

        if (!['APPROVED', 'REJECTED'].includes(status)) {
            res.status(400).json({ error: 'status must be APPROVED or REJECTED' });
            return;
        }
        if (status === 'REJECTED' && !rejection_reason) {
            res.status(400).json({ error: 'rejection_reason is required when rejecting a profile' });
            return;
        }

        await pool.query(
            'UPDATE profiles SET verification_status = $1, updated_at = NOW() WHERE id = $2',
            [status, req.params.profileId]
        );

        // Also update document status if approving
        if (status === 'APPROVED') {
            await pool.query(
                `UPDATE documents SET status = 'APPROVED', updated_at = NOW() WHERE owner_id = $1`,
                [req.params.profileId]
            );
        }

        res.json({ message: `Profile ${status.toLowerCase()}` });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to verify profile' });
    }
});

// GET /api/admin/documents/:profileId
router.get('/documents/:profileId', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        const result = await pool.query(
            'SELECT * FROM documents WHERE owner_id = $1 ORDER BY created_at DESC',
            [req.params.profileId]
        );
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch documents' });
    }
});

// GET /api/admin/subscribers/search?q=&role=&page=&limit=
router.get('/subscribers/search', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        const { q, role, page = '1', limit = '20' } = req.query as Record<string, string>;
        const offset = (parseInt(page) - 1) * parseInt(limit);
        const params: any[] = [];
        let idx = 1;
        let filters = '';

        if (q) {
            filters += ` AND (p.full_name ILIKE $${idx} OR p.phone ILIKE $${idx} OR p.email ILIKE $${idx})`;
            params.push(`%${q}%`); idx++;
        }
        if (role) { filters += ` AND p.role = $${idx++}`; params.push(role); }

        const countRes = await pool.query(
            `SELECT COUNT(*) FROM profiles p WHERE 1=1${filters}`,
            params
        );
        const rows = await pool.query(
            `SELECT p.id, p.full_name, p.phone, p.email, p.role, p.kyc_status,
                    p.verification_status, p.created_at,
                    c.company_name
             FROM profiles p
             LEFT JOIN companies c ON p.company_id = c.id
             WHERE 1=1${filters}
             ORDER BY p.created_at DESC
             LIMIT $${idx++} OFFSET $${idx++}`,
            [...params, parseInt(limit), offset]
        );

        res.json({
            data: rows.rows,
            total: parseInt(countRes.rows[0].count),
            page: parseInt(page),
            limit: parseInt(limit),
        });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to search subscribers' });
    }
});

// PATCH /api/admin/profiles/:id/role — assign role to a profile
router.patch('/profiles/:id/role', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        const { role } = req.body;
        const validRoles = ['OWNER', 'SUBSCRIBER', 'ADMIN'];
        if (!validRoles.includes(role)) {
            res.status(400).json({ error: `Invalid role. Must be one of: ${validRoles.join(', ')}` });
            return;
        }

        const result = await pool.query(
            `UPDATE profiles SET role = $1, updated_at = NOW() WHERE id = $2 RETURNING id, full_name, role`,
            [role, req.params.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Profile not found' }); return; }
        res.json({ data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update role' });
    }
});

// KYC-08  PATCH /api/admin/kyc/:id/review — admin approves or rejects a subscriber's KYC
router.patch('/kyc/:id/review', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { decision, rejection_reason } = req.body as {
            decision: 'APPROVED' | 'REJECTED';
            rejection_reason?: string;
        };

        if (!['APPROVED', 'REJECTED'].includes(decision)) {
            res.status(400).json({ error: 'decision must be APPROVED or REJECTED' });
            return;
        }
        if (decision === 'REJECTED' && !rejection_reason) {
            res.status(400).json({ error: 'rejection_reason is required when rejecting' });
            return;
        }

        const newStatus = decision === 'APPROVED' ? 'COMPLETED' : 'FAILED';
        const result = await pool.query(
            `UPDATE profiles
                SET kyc_status = $1,
                    kyc_completed_at = CASE WHEN $1 = 'COMPLETED' THEN NOW() ELSE kyc_completed_at END,
                    updated_at = NOW()
              WHERE id = $2
              RETURNING id, kyc_status`,
            [newStatus, req.params.id]
        );

        if (result.rows.length === 0) {
            res.status(404).json({ error: 'Profile not found' });
            return;
        }

        res.json({ data: result.rows[0] });
    } catch (err: any) {
        console.error('[KYC-08 Error]', err?.message || err);
        res.status(500).json({ error: 'Failed to review KYC' });
    }
});

// GET /api/admin/run-overdue-collections — JOB-01 manual trigger (admin/owner only)
router.get('/run-overdue-collections', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        await runOverdueCollections();
        res.json({ message: 'Overdue collections check triggered successfully' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to run overdue collections check' });
    }
});

// GET /api/admin/run-compliance-reminders — JOB-02 manual trigger (admin/owner only)
router.get('/run-compliance-reminders', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!requireAdmin(req, res)) return;
    try {
        await runComplianceReminders();
        res.json({ message: 'Compliance reminders triggered successfully' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to run compliance reminders' });
    }
});

export default router;
