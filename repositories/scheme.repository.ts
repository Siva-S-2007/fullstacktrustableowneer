import pool from '../config/db';

export async function getById(id: string) {
    const result = await pool.query(
        `SELECT s.*, (SELECT COUNT(*) FROM scheme_enrollments se WHERE se.scheme_id = s.id) as enrollment_count
         FROM schemes s WHERE s.id = $1`,
        [id]
    );
    return result.rows[0] || null;
}

export async function list(filters: { ownerId?: string; status?: string; search?: string; companyId?: string } = {}) {
    let query = `SELECT s.*, (SELECT COUNT(*) FROM scheme_enrollments se WHERE se.scheme_id = s.id) as enrollment_count
                 FROM schemes s WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;
    if (filters.ownerId) { query += ` AND s.owner_id = $${idx++}`; params.push(filters.ownerId); }
    if (filters.companyId) { query += ` AND s.company_id = $${idx++}`; params.push(filters.companyId); }
    if (filters.status) { query += ` AND s.status = $${idx++}`; params.push(filters.status); }
    if (filters.search) { query += ` AND s.name ILIKE $${idx++}`; params.push(`%${filters.search}%`); }
    query += ' ORDER BY s.created_at DESC';
    const result = await pool.query(query, params);
    return result.rows;
}

export async function create(ownerId: string, data: Record<string, any>) {
    const result = await pool.query(
        `INSERT INTO schemes (owner_id, company_id, name, chit_value, members_count, duration_months,
         monthly_due, foreman_commission, start_date, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [ownerId, data.company_id, data.name, data.chit_value, data.members_count,
         data.duration_months, data.monthly_due, data.foreman_commission || 5,
         data.start_date, data.status || 'DRAFT']
    );
    return result.rows[0];
}

export async function update(id: string, data: Record<string, any>) {
    const keys = Object.keys(data).filter(k => !['id', 'created_at', 'owner_id'].includes(k));
    if (keys.length === 0) return null;
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    const values = keys.map(k => data[k]);
    const result = await pool.query(
        `UPDATE schemes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, ...values]
    );
    return result.rows[0];
}
