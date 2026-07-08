import { Router, Response } from 'express';
import pool from '../config/db';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();
// PUT /api/profiles/minimal
router.put('/minimal', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { full_name, city } = req.body;
        const result = await pool.query(
            `UPDATE profiles SET full_name = $1, city = $2, updated_at = NOW()
             WHERE id = $3 RETURNING full_name, city`,
            [full_name, city, req.user!.id]
        );
        res.json({ success: true, data: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ success: false, error: 'Failed to update profile' });
    }
});
// GET /api/profiles/:id
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const result = await pool.query(
            `SELECT p.*, row_to_json(c) as companies
             FROM profiles p
             LEFT JOIN companies c ON p.company_id = c.id
             WHERE p.id = $1`,
            [id]
        );
        if (result.rows.length === 0) {
            res.status(404).json({ error: 'Profile not found' });
            return;
        }
        
        let profile = result.rows[0];

        res.json(profile);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to fetch profile' });
    }
});

// POST /api/profiles/:id/submit-verification
router.post('/:id/submit-verification', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (id !== req.user!.id) {
            res.status(403).json({ error: 'Cannot submit verification for another user' }); return;
        }
        const result = await pool.query(
            "UPDATE profiles SET verification_status = 'SUBMITTED', updated_at = NOW() WHERE id = $1 RETURNING *",
            [id]
        );
        if (result.rows.length === 0) {
            res.status(404).json({ error: 'Profile not found' });
            return;
        }
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to submit profile for verification' });
    }
});
// PUT /api/profiles/kyc
router.put('/kyc', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;

    const {
      date_of_birth,
      aadhaar_number,
      account_holder_name,
      ifsc_code,
      nominee_name
    } = req.body;

    // Basic validation
    if (!date_of_birth || !aadhaar_number || aadhaar_number.length !== 12) {
      return res.status(400).json({ error: 'Valid DOB and Aadhaar required' });
    }

    // Age validation
    const dob = new Date(date_of_birth);
    const ageDiff = Date.now() - dob.getTime();
    const ageDate = new Date(ageDiff);
    const age = Math.abs(ageDate.getUTCFullYear() - 1970);

    if (age < 18) {
      return res.status(400).json({ error: 'User must be at least 18 years old' });
    }

    // Aadhaar validation
    if (!/^\d{12}$/.test(aadhaar_number)) {
      return res.status(400).json({ error: 'Invalid Aadhaar number' });
    }

    // Mask Aadhaar
    const maskedAadhaar = aadhaar_number.replace(/\d(?=\d{4})/g, '*');

    // Update DB
    const result = await pool.query(
      `UPDATE profiles
       SET date_of_birth = $1,
           aadhaar_number = $2,
           account_holder_name = $3,
           ifsc_code = $4,
           nominee_name = $5,
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        date_of_birth,
        maskedAadhaar,
        account_holder_name || null,
        ifsc_code || null,
        nominee_name || null,
        userId
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    return res.status(200).json({
      success: true,
      message: 'KYC updated successfully',
      data: result.rows[0]
    });

  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to update KYC' });
  }
});

// PUT /api/profiles/:id
router.put('/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (id !== req.user!.id && req.user!.role !== 'ADMIN' && req.user!.role !== 'OWNER') {
            res.status(403).json({ error: 'Cannot update another user\'s profile' }); return;
        }
        const fields = { ...req.body };

        // Map frontend fields to DB columns
        const dbFields: any = {};
        if (fields.full_name !== undefined) dbFields.full_name = fields.full_name;
        if (fields.phone !== undefined) dbFields.phone = fields.phone;
        if (fields.email !== undefined) dbFields.email = fields.email;
        if (fields.role !== undefined) dbFields.role = fields.role;
        if (fields.verification_status !== undefined) dbFields.verification_status = fields.verification_status;
        if (fields.company_id !== undefined) dbFields.company_id = fields.company_id;
        if (fields.gender !== undefined) dbFields.gender = fields.gender;
        
        // Date of birth
        if (fields.dob !== undefined) dbFields.dob = fields.dob;
        if (fields.date_of_birth !== undefined) dbFields.dob = fields.date_of_birth;

        // Address mapping
        if (fields.address !== undefined) dbFields.perm_address_line1 = fields.address;
        if (fields.perm_address_line1 !== undefined) dbFields.perm_address_line1 = fields.perm_address_line1;
        
        if (fields.city !== undefined) dbFields.perm_city = fields.city;
        if (fields.perm_city !== undefined) dbFields.perm_city = fields.perm_city;

        if (fields.state !== undefined) dbFields.perm_state = fields.state;
        if (fields.perm_state !== undefined) dbFields.perm_state = fields.perm_state;

        if (fields.pin !== undefined) dbFields.perm_pincode = fields.pin;
        if (fields.perm_pincode !== undefined) dbFields.perm_pincode = fields.perm_pincode;

        // KYC / sensitive fields
        if (fields.pan_number !== undefined) dbFields.pan_number_encrypted = fields.pan_number;
        if (fields.pan_number_encrypted !== undefined) dbFields.pan_number_encrypted = fields.pan_number_encrypted;

        if (fields.aadhaar_number !== undefined) dbFields.aadhaar_number_masked = fields.aadhaar_number;
        if (fields.aadhaar_number_masked !== undefined) dbFields.aadhaar_number_masked = fields.aadhaar_number_masked;

        // Other fields
        const OTHER_DB_KEYS = [
            'occupation_type', 'employment_status', 'monthly_income', 'employer_name',
            'nominee_name', 'account_holder_name', 'ifsc_code', 'bank_name', 'bank_account_encrypted'
        ];
        for (const k of OTHER_DB_KEYS) {
            if (fields[k] !== undefined) {
                dbFields[k] = fields[k];
            }
        }

        const keys = Object.keys(dbFields);
        if (keys.length === 0) {
            const currentResult = await pool.query('SELECT * FROM profiles WHERE id = $1', [id]);
            if (currentResult.rows.length === 0) {
                res.status(404).json({ error: 'Profile not found' });
                return;
            }
            res.json(currentResult.rows[0]);
            return;
        }

        const sets = keys.map((k, i) => `${k} = $${i + 2}`);
        const values = keys.map(k => dbFields[k]);

        const result = await pool.query(
            `UPDATE profiles SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [id, ...values]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'Profile not found' }); return; }
        res.json(result.rows[0]);
    } catch (err: any) {
        console.error('[Profiles] Update error:', err.message);
        res.status(500).json({ error: 'Failed to update profile' });
    }
});

// POST /api/profiles (upsert by phone)
router.post('/', async (req: AuthRequest, res: Response) => {
    try {
        const data = req.body;
        const result = await pool.query(
            `INSERT INTO profiles (full_name, phone, email, role, verification_status, employment_status, monthly_income, pan_number, aadhaar_number)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (phone) DO UPDATE SET
                full_name = EXCLUDED.full_name,
                email = EXCLUDED.email,
                employment_status = EXCLUDED.employment_status,
                monthly_income = EXCLUDED.monthly_income,
                pan_number = EXCLUDED.pan_number,
                aadhaar_number = EXCLUDED.aadhaar_number,
                updated_at = NOW()
             RETURNING *`,
            [data.full_name, data.phone, data.email, data.role || 'SUBSCRIBER', data.verification_status || 'PENDING',
             data.employment_status, data.monthly_income || 0, data.pan_number, data.aadhaar_number]
        );
        res.json(result.rows[0]);
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to create/update profile' });
    }
});

export default router;
