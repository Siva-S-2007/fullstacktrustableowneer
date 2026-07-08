import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();

// POST /api/companies/setup
router.post('/setup', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const {
            name,
            company_name,
            pan,
            company_pan,
            gst,
            gst_number,
            cin,
            cin_number,
            bank_name,
            account_number,
            ifsc_code,
            branch_name,
            account_type,
            pso_registration_number,
            pso_registration_date,
            pso_expiry_date
        } = req.body;

        const finalCompanyName = company_name || name || 'Temp Chit Company';
        const finalPan = pan || company_pan || null;
        const finalGst = gst || gst_number || null;
        const finalCin = cin || cin_number || null;

        // HARD GATE 1: Company name validation - relaxed for non-mandatory registration
        // (Only enforce if a company name is supplied, and let's make it a loose check)
        const lowerName = finalCompanyName.toLowerCase();
        if (
            lowerName !== 'temp chit company' &&
            !lowerName.includes('chit') &&
            !lowerName.includes('chitty') &&
            !lowerName.includes('kuri')
        ) {
            // Log a warning or allow it as per the user's non-mandatory request
            console.warn(`[Companies Setup] Registering company name "${finalCompanyName}" without mandatory CFA keywords`);
        }

        // HARD GATE 2: Account type validation (only if provided or default to CURRENT)
        const normalizedAccountType = (account_type || 'CURRENT').toUpperCase();
        if (account_type && normalizedAccountType !== 'CURRENT') {
            return res.status(400).json({
                success: false,
                error: "Only CURRENT account type is allowed as per RBI rules."
            });
        }

        const result = await pool.query(
            `INSERT INTO companies (
                owner_id,
                name,
                company_name,
                cin,
                pan_number_encrypted,
                gst_number,
                status,
                bank_name,
                bank_account_encrypted,
                ifsc_code,
                branch_name,
                account_type,
                pso_registration_number,
                pso_registration_date,
                pso_expiry_date
            )
            VALUES (
                $1,$2,$3,$4,$5,$6,'APPROVED',$7,$8,$9,$10,$11,$12,$13,$14
            )
            RETURNING *`,
            [
                req.user!.id,
                finalCompanyName,
                finalCompanyName,
                finalCin,
                finalPan,
                finalGst,
                bank_name || null,
                account_number || null,
                ifsc_code || null,
                branch_name || null,
                normalizedAccountType,
                pso_registration_number || null,
                pso_registration_date || null,
                pso_expiry_date || null
            ]
        );

        const company = result.rows[0];

        // Link company to profile
        await pool.query(
            'UPDATE profiles SET company_id = $1 WHERE id = $2',
            [company.id, req.user!.id]
        );

        // Update verification status to APPROVED
        await pool.query(
            `UPDATE profiles 
             SET verification_status = 'APPROVED' 
             WHERE id = $1`,
            [req.user!.id]
        );

        res.status(201).json(company);

    } catch (err: any) {
        console.error('[Companies] Setup error:', err.message);
        res.status(500).json({ error: 'Failed to set up company' });
    }
});

// PUT /api/companies/:id
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const {
            bank_name,
            branch_name,
            account_number,
            ifsc_code,
            account_type,
            pso_registration_number,
            pso_registration_date,
            pso_expiry_date
        } = req.body;

        // Verify that the user owns this company
        const checkResult = await pool.query(
            'SELECT owner_id FROM companies WHERE id = $1',
            [id]
        );
        if (checkResult.rows.length === 0) {
            return res.status(404).json({ error: 'Company not found' });
        }
        if (checkResult.rows[0].owner_id !== req.user!.id) {
            return res.status(403).json({ error: 'Unauthorized to update this company' });
        }

        // Validate account type if provided
        let normalizedType = undefined;
        if (account_type) {
            normalizedType = account_type.toUpperCase();
            if (normalizedType !== 'CURRENT') {
                return res.status(400).json({
                    success: false,
                    error: "Only CURRENT account type is allowed as per RBI rules."
                });
            }
        }

        // Update company fields
        const result = await pool.query(
            `UPDATE companies 
             SET bank_name = COALESCE($1, bank_name),
                 bank_account_encrypted = COALESCE($2, bank_account_encrypted),
                 ifsc_code = COALESCE($3, ifsc_code),
                 branch_name = COALESCE($4, branch_name),
                 account_type = COALESCE($5, account_type),
                 pso_registration_number = COALESCE($6, pso_registration_number),
                 pso_registration_date = COALESCE($7, pso_registration_date),
                 pso_expiry_date = COALESCE($8, pso_expiry_date),
                 status = 'APPROVED',
                 updated_at = NOW()
             WHERE id = $9
             RETURNING *`,
            [
                bank_name || null,
                account_number || null,
                ifsc_code || null,
                branch_name || null,
                normalizedType || null,
                pso_registration_number || null,
                pso_registration_date || null,
                pso_expiry_date || null,
                id
            ]
        );

        // Update profile verification status to APPROVED
        await pool.query(
            `UPDATE profiles 
             SET verification_status = 'APPROVED' 
             WHERE id = $1`,
            [req.user!.id]
        );

        res.json(result.rows[0]);
    } catch (err: any) {
        console.error('[Companies] Update error:', err.message);
        res.status(500).json({ error: 'Failed to update company' });
    }
});

// GET /api/companies/:id
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id]);
        if (result.rows.length === 0) { res.status(404).json({ error: 'Company not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch company' });
    }
});

export default router;
