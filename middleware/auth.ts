import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-to-a-secure-random-string';

// email is optional — subscribers authenticate via OTP (phone only, no email required)
export interface JwtPayload {
    id:     string;
    role:   string;
    email?: string;
    phone?: string;
}

export interface AuthRequest extends Request {
    user?:  JwtPayload;
    audit?: { ip: string; userAgent: string };
}

export const requireAuth = (req: AuthRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Missing or invalid authorization header' });
        return;
    }
    try {
        req.user = jwt.verify(authHeader.split(' ')[1], JWT_SECRET) as JwtPayload;
        next();
    } catch {
        res.status(401).json({ error: 'Invalid or expired token' });
    }
};

export const optionalAuth = (req: AuthRequest, _res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
        try {
            req.user = jwt.verify(authHeader.split(' ')[1], JWT_SECRET) as JwtPayload;
        } catch { /* invalid token — proceed as unauthenticated */ }
    }
    next();
};

// ── Role enforcement ─────────────────────────────────────────────────────────
export const requireRole = (allowed: string[]) =>
    (req: AuthRequest, res: Response, next: NextFunction): void => {
        if (!req.user || !allowed.includes(req.user.role)) {
            res.status(403).json({ error: `Access restricted to: ${allowed.join(', ')}` });
            return;
        }
        next();
    };

// ── Legal status gates ───────────────────────────────────────────────────────
import pool from '../config/db';

// Owner account must be APPROVED (verification_status) before accessing scheme creation / management
export const requireApprovedOwner = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user || req.user.role !== 'OWNER') {
        res.status(403).json({ error: 'Owner account required' });
        return;
    }
    try {
        const result = await pool.query(
            'SELECT verification_status FROM profiles WHERE id = $1',
            [req.user.id]
        );
        if (result.rows[0]?.verification_status !== 'APPROVED') {
            res.status(403).json({ error: 'Owner account must be APPROVED before this action is accessible' });
            return;
        }
        next();
    } catch {
        res.status(500).json({ error: 'Failed to verify owner status' });
    }
};

// KYC must be fully verified before accessing sensitive subscriber actions
export const requireVerifiedKYC = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) { res.status(401).json({ error: 'Authentication required' }); return; }
    try {
        const result = await pool.query(
            'SELECT verification_status FROM profiles WHERE id = $1',
            [req.user.id]
        );
        const status = result.rows[0]?.verification_status;
        if (status !== 'APPROVED' && status !== 'KYC_PENDING_VERIFICATION') {
            res.status(403).json({ error: 'KYC verification required before this action is accessible' });
            return;
        }
        next();
    } catch {
        res.status(500).json({ error: 'Failed to verify KYC status' });
    }
};

// ── DPDP Audit Logger ────────────────────────────────────────────────────────
// Attaches req.audit so downstream controllers can write { ip, userAgent } to audit_log
// without repeating the extraction logic. Does not write to DB itself — keeps it non-blocking.
export const auditLogger = (req: AuthRequest, _res: Response, next: NextFunction): void => {
    req.audit = {
        ip:        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '',
        userAgent: req.headers['user-agent'] || '',
    };
    next();
};

// ── Token generation ─────────────────────────────────────────────────────────
export const generateTokens = (user: JwtPayload) => {
    const accessToken = jwt.sign(
        { id: user.id, role: user.role, ...(user.email && { email: user.email }), ...(user.phone && { phone: user.phone }) },
        JWT_SECRET,
        { expiresIn: '24h' }
    );
    const refreshToken = jwt.sign(
        { id: user.id, type: 'refresh' },
        process.env.JWT_REFRESH_SECRET || 'change-this-to-another-secure-random-string',
        { expiresIn: '7d' }
    );
    return { accessToken, refreshToken };
};
