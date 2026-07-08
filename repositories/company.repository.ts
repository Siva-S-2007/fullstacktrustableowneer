import pool from '../config/db';

export async function getById(id: string) {
    const result = await pool.query('SELECT * FROM companies WHERE id = $1', [id]);
    return result.rows[0] || null;
}

export async function getByOwnerId(ownerId: string) {
    const result = await pool.query(
        'SELECT * FROM companies WHERE owner_id = $1',
        [ownerId]
    );
    return result.rows;
}

export async function create(data: Record<string, any>) {
    const result = await pool.query(
        `INSERT INTO companies (owner_id, name, company_name, cin, gst_number, status, bank_name, ifsc_code, branch_name)
         VALUES ($1,$2,$3,$4,$5,'PENDING',$6,$7,$8) RETURNING *`,
        [data.owner_id, data.name, data.company_name || data.name, data.cin || null, data.gst_number,
         data.bank_name, data.ifsc_code, data.branch_name]
    );
    return result.rows[0];
}

export async function update(id: string, data: Record<string, any>) {
    const keys = Object.keys(data).filter(k => !['id', 'created_at', 'owner_id'].includes(k));
    if (keys.length === 0) return null;
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    const values = keys.map(k => data[k]);
    const result = await pool.query(
        `UPDATE companies SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, ...values]
    );
    return result.rows[0];
}

export async function getSchemes(companyId: string) {
    const result = await pool.query(
        `SELECT s.*, (SELECT COUNT(*) FROM scheme_enrollments se WHERE se.scheme_id = s.id) as enrollment_count
         FROM schemes s WHERE s.company_id = $1 ORDER BY s.created_at DESC`,
        [companyId]
    );
    return result.rows;
}
