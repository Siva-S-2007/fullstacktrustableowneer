import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/consent?consentType=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const profileId = req.user!.id;
        const { consentType } = req.query;
        let query = 'SELECT * FROM consent_records WHERE profile_id = $1';
        const params: any[] = [profileId];
        let idx = 2;
        if (consentType) { query += ` AND consent_type = $${idx++}`; params.push(consentType); }
        query += ' ORDER BY created_at DESC';
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch consent records' });
    }
});

// POST /api/consent — Record a consent event (UIDAI, DPDP, T&C, etc.)
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { consent_type, consent_text, related_entity_type, related_entity_id, ip_address, user_agent, device_fingerprint } = req.body;
        const result = await pool.query(
            `INSERT INTO consent_records (profile_id, consent_type, consent_given, consent_text, related_entity_type, related_entity_id, ip_address, user_agent, device_fingerprint)
             VALUES ($1,$2,TRUE,$3,$4,$5,$6,$7,$8) RETURNING *`,
            [req.user!.id, consent_type, consent_text, related_entity_type || null, related_entity_id || null,
             req.ip || ip_address || null, user_agent || null, device_fingerprint || null]
        );
        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to record consent' });
    }
});

export default router;
