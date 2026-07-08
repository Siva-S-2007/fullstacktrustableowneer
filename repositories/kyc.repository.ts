import pool from '../config/db';

export async function getByUserId(userId: string) {
    const result = await pool.query(
        'SELECT * FROM profiles WHERE id = $1',
        [userId]
    );
    return result.rows[0] || null;
}

export async function updateKycStatus(userId: string, status: string) {
    const result = await pool.query(
        `UPDATE profiles SET kyc_status = $1, kyc_completed_at = NOW(), updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [status, userId]
    );
    return result.rows[0];
}

export async function submitIdentity(userId: string, data: { aadhaarMasked: string; pan: string }) {
    const result = await pool.query(
        `UPDATE profiles SET aadhaar_number_masked = $1, kyc_status = 'IN_PROGRESS', updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [data.aadhaarMasked, userId]
    );
    return result.rows[0];
}

export async function submitBanking(userId: string, data: {
    bank_name: string; ifsc_code: string; account_type: string; bank_account_encrypted: string;
}) {
    const result = await pool.query(
        `UPDATE profiles SET bank_name = $1, ifsc_code = $2, account_type = $3,
         bank_account_encrypted = $4, updated_at = NOW() WHERE id = $5 RETURNING *`,
        [data.bank_name, data.ifsc_code, data.account_type, data.bank_account_encrypted, userId]
    );
    return result.rows[0];
}

export async function setBankVerified(userId: string, bankName?: string) {
    const result = await pool.query(
        `UPDATE profiles
            SET bank_verified = TRUE,
                bank_name = COALESCE($2, bank_name),
                updated_at = NOW()
          WHERE id = $1
          RETURNING bank_verified, bank_name, ifsc_code`,
        [userId, bankName || null]
    );
    return result.rows[0];
}

export async function submitProfessional(userId: string, data: {
    occupation_type: string; employment_status: string; monthly_income: number; employer_name?: string;
}) {
    const result = await pool.query(
        `UPDATE profiles SET occupation_type = $1, employment_status = $2,
         monthly_income = $3, employer_name = $4, updated_at = NOW() WHERE id = $5 RETURNING *`,
        [data.occupation_type, data.employment_status, data.monthly_income, data.employer_name || null, userId]
    );
    return result.rows[0];
}

// Step 4 — Nominee details (mandatory for chit fund participation)
export async function submitNominee(enrollmentId: string, data: {
    name: string;
    relationship: string;
    phone: string;
    gender?: string;
    guardian_name?: string;
    guardian_relationship?: string;
}) {
    const result = await pool.query(
        `INSERT INTO scheme_nominees
           (enrollment_id, name, relationship, phone, gender, guardian_name, guardian_relationship)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (enrollment_id) DO UPDATE
           SET name = EXCLUDED.name,
               relationship = EXCLUDED.relationship,
               phone = EXCLUDED.phone,
               gender = EXCLUDED.gender,
               guardian_name = EXCLUDED.guardian_name,
               guardian_relationship = EXCLUDED.guardian_relationship
         RETURNING *`,
        [
            enrollmentId,
            data.name,
            data.relationship,
            data.phone,
            data.gender || null,
            data.guardian_name || null,
            data.guardian_relationship || null,
        ]
    );
    return result.rows[0];
}
