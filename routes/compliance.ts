import { Router, Response, Request } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/compliance?companyId=&schemeId=&status=
router.get('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { companyId, schemeId, status } = req.query;
        let query = 'SELECT ci.*, d.file_path as document_path FROM compliance_items ci LEFT JOIN documents d ON ci.document_id = d.id WHERE 1=1';
        const params: any[] = [];
        let idx = 1;

        if (companyId) { query += ` AND ci.company_id = $${idx++}`; params.push(companyId); }
        if (schemeId) { query += ` AND ci.scheme_id = $${idx++}`; params.push(schemeId); }
        if (status) { query += ` AND ci.status = $${idx++}`; params.push(status); }

        query += ' ORDER BY ci.due_date ASC';
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch compliance items' });
    }
});

// POST /api/compliance
router.post('/', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { company_id, scheme_id, item_type, description, due_date, document_id } = req.body;
        const result = await pool.query(
            `INSERT INTO compliance_items (company_id, scheme_id, item_type, description, due_date, document_id)
             VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
            [company_id, scheme_id, item_type, description, due_date, document_id]
        );
        res.status(201).json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to create compliance item' });
    }
});

// PUT /api/compliance/:id — OWNER/ADMIN only
const COMPLIANCE_UPDATABLE = new Set(['status', 'description', 'due_date', 'document_id', 'item_type']);
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }
        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                `SELECT 1 FROM compliance_items ci JOIN schemes s ON ci.scheme_id = s.id WHERE ci.id = $1 AND s.owner_id = $2`,
                [req.params.id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }
        const fields = req.body;
        const keys = Object.keys(fields).filter(k => COMPLIANCE_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }
        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);
        const result = await pool.query(
            `UPDATE compliance_items SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Compliance item not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update compliance item' });
    }
});

// PATCH /api/compliance/:id — COMP-03: OWNER/ADMIN only
router.patch('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        if (req.user!.role !== 'OWNER' && req.user!.role !== 'ADMIN') {
            res.status(403).json({ error: 'Owner access required' }); return;
        }
        if (req.user!.role === 'OWNER') {
            const ownerCheck = await pool.query(
                `SELECT 1 FROM compliance_items ci JOIN schemes s ON ci.scheme_id = s.id WHERE ci.id = $1 AND s.owner_id = $2`,
                [req.params.id, req.user!.id]
            );
            if (ownerCheck.rows.length === 0) { res.status(403).json({ error: 'Unauthorized' }); return; }
        }
        const fields = req.body;
        const keys = Object.keys(fields).filter(k => COMPLIANCE_UPDATABLE.has(k));
        if (keys.length === 0) { res.status(400).json({ error: 'No valid fields to update' }); return; }
        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => fields[k]);
        const result = await pool.query(
            `UPDATE compliance_items SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Compliance item not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update compliance item' });
    }
});

// GET /api/compliance/pso-status?companyId=
router.get('/pso-status', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { companyId } = req.query;

        const result = await pool.query(
            'SELECT pso_expiry_date FROM companies WHERE id = $1',
            [companyId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Company not found' });
        }

        const company = result.rows[0];

        if (!company.pso_expiry_date) {
            return res.status(400).json({ error: 'PSO expiry date not set' });
        }

        const expiry = new Date(company.pso_expiry_date);
        const now = new Date();

        const daysLeft = Math.ceil(
            (expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
        );

        let status = 'ACTIVE';
        if (daysLeft < 0) status = 'EXPIRED';
        else if (daysLeft <= 30) status = 'WARNING';

        res.json({
            success: true,
            data: {
                status,
                days_left: daysLeft
            }
        });

    } catch (err: any) {
        res.status(500).json({ error: 'Failed to check PSO status' });
    }
});

// GET /api/compliance/scheme-readiness/:schemeId
router.get('/scheme-readiness/:schemeId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            `SELECT gate_form1_uploaded, gate_fd_receipt_uploaded, gate_chit_agreement_signed,
                    gate_registration_cert_uploaded, gate_commencement_cert_uploaded,
                    gate_pso_valid, gate_all_subscribers_signed
             FROM schemes WHERE id = $1`,
            [req.params.schemeId]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Scheme not found' }); return; }
        const gates = result.rows[0];
        const allGreen = Object.values(gates).every(v => v === true);
        res.json({ gates, all_gates_passed: allGreen, can_conduct_auction: gates.gate_commencement_cert_uploaded && gates.gate_pso_valid });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to check scheme readiness' });
    }
});

// PUT /api/compliance/scheme-gate/:schemeId
router.put('/scheme-gate/:schemeId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { gate_name, value } = req.body;
        const validGates = ['gate_form1_uploaded', 'gate_fd_receipt_uploaded', 'gate_chit_agreement_signed',
            'gate_registration_cert_uploaded', 'gate_commencement_cert_uploaded', 'gate_pso_valid', 'gate_all_subscribers_signed'];
        if (!validGates.includes(gate_name)) { res.status(400).json({ error: 'Invalid gate name' }); return; }

        const result = await pool.query(
            `UPDATE schemes SET ${gate_name} = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [req.params.schemeId, value]
        );
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to update scheme gate' });
    }
});
// POST /api/compliance/mock-verify
router.post('/mock-verify', async (req: Request, res: Response) => {
  try {
    const { aadhaar_number, pan_number } = req.body;

    // Convert safely to string
    const aadhaar = String(aadhaar_number || '').trim();
    const pan = String(pan_number || '').trim();

    // Validation: at least one required
    if (!aadhaar && !pan) {
      return res.status(400).json({
        success: false,
        error: 'Aadhaar or PAN required'
      });
    }

    // Aadhaar validation (12 digits)
    if (aadhaar && !/^\d{12}$/.test(aadhaar)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Aadhaar number'
      });
    }

    // PAN validation (ABCDE1234F format)
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid PAN number'
      });
    }

    // Simulate API delay (1000ms)
    setTimeout(() => {
      res.status(200).json({
        success: true,
        verified: true,
        name_match: true
      });
    }, 1000);

  } catch (err) {
    console.error('Mock KYC Error:', err);
    return res.status(500).json({
      success: false,
      error: 'Mock verification failed'
    });
  }
});

export default router;
