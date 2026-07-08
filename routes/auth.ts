import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../config/db';
import { AuthRequest, requireAuth, generateTokens, auditLogger } from '../middleware/auth';

// Temporary in-memory OTP store
// Key = mobile number, Value = { otp, expiresAt }
const otpStore: Record<string, { otp: string; expiresAt: Date }> = {};

const router = Router();

// POST /api/auth/signup
router.post('/signup', async (req: AuthRequest, res: Response) => {
    try {
        const { email, password, username, signup_context, role } = req.body;

        if (!email || !password) {
            res.status(400).json({ error: 'Email and password are required' });
            return;
        }

        // Check if user exists
        const existing = await pool.query('SELECT id FROM profiles WHERE email = $1', [email]);
        if (existing.rows.length > 0) {
            res.status(409).json({ error: 'User with this email already exists' });
            return;
        }

        const password_hash = await bcrypt.hash(password, 10);

        const result = await pool.query(
            `INSERT INTO profiles (email, password_hash, username, signup_context, role)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, email, role, full_name, verification_status`,
            [email, password_hash, username || null, signup_context || null, role || 'SUBSCRIBER']
        );

        const user = result.rows[0];
        const tokens = generateTokens({ id: user.id, email: user.email, role: user.role });

        res.status(201).json({
            user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name },
            session: { access_token: tokens.accessToken, refresh_token: tokens.refreshToken }
        });
    } catch (err: any) {
        console.error('[Auth] Signup error:', err.message);
        res.status(500).json({ error: 'Failed to create account' });
    }
});

// POST /api/auth/send-otp
router.post('/send-otp', async (req: AuthRequest, res: Response) => {
    try {
        const { mobile_number } = req.body;

        // 1. Validate mobile number
        if (!mobile_number || mobile_number.length !== 10) {
            res.status(400).json({ 
                success: false, 
                error: "Valid 10-digit mobile number is required" 
            });
            return;
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
        otpStore[mobile_number] = { otp, expiresAt };
        console.log(`Mock SMS: Your Trustable OTP is ${otp}`);

        res.status(200).json({ 
            success: true, 
            message: "OTP sent successfully" 
        });

    } catch (err: any) {
        console.error('[Auth] Send OTP error:', err.message);
        res.status(500).json({ success: false, error: "Failed to send OTP" });
    }
});

// POST /api/auth/verify-otp
router.post('/verify-otp', async (req: AuthRequest, res: Response) => {
    try {
        const { mobile_number, otp_code } = req.body;

        if (!mobile_number || !otp_code) {
            res.status(400).json({ 
                success: false, 
                error: "mobile_number and otp_code are required" 
            });
            return;
        }
        const record = otpStore[mobile_number];
        if (!record) {
            res.status(400).json({ 
                success: false, 
                error: "OTP not found. Please request a new OTP" 
            });
            return;
        }

        const now = new Date();
        if (now > record.expiresAt) {
            delete otpStore[mobile_number]; // clean up expired OTP
            res.status(400).json({ 
                success: false, 
                error: "OTP has expired. Please request a new OTP" 
            });
            return;
        }
        if (record.otp !== otp_code) {
            res.status(400).json({ 
                success: false, 
                error: "Invalid OTP" 
            });
            return;
        }

       
        delete otpStore[mobile_number];

        let user;
        const existing = await pool.query(
            'SELECT id, phone,email, role, full_name FROM profiles WHERE phone = $1',
            [mobile_number]
        );

        if (existing.rows.length === 0) {
            const newUser = await pool.query(
                `INSERT INTO profiles (phone, role) 
                 VALUES ($1, 'SUBSCRIBER') 
                 RETURNING id, phone,email, role, full_name`,
                [mobile_number]
            );
            user = newUser.rows[0];
        } else {
            user = existing.rows[0];
        }

        const tokens = generateTokens({ 
            id:    user.id, 
            role:  user.role,
            phone: user.phone,
            ...(user.email ? { email: user.email } : {}),
        });

        res.status(200).json({
            success: true,
            data: {
                user: { 
                    id: user.id, 
                    phone: user.phone, 
                    role: user.role, 
                    full_name: user.full_name 
                },
                session: {
                    access_token: tokens.accessToken,
                    refresh_token: tokens.refreshToken
                }
            }
        });

    } catch (err: any) {
        console.error('[Auth] Verify OTP error:', err.message);
        res.status(500).json({ success: false, error: "OTP verification failed" });
    }
});




// POST /api/auth/login
router.post('/login', async (req: AuthRequest, res: Response) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            res.status(400).json({ error: 'Email and password are required' });
            return;
        }

        const result = await pool.query(
            'SELECT id, email, password_hash, role, full_name, verification_status FROM profiles WHERE email = $1',
            [email]
        );

        if (result.rows.length === 0) {
            res.status(401).json({ error: 'Invalid email or password' });
            return;
        }

        const user = result.rows[0];

        if (!user.password_hash) {
            res.status(401).json({ error: 'This account does not have a password. It may be a proxy account.' });
            return;
        }

        const valid = await bcrypt.compare(password, user.password_hash);
        if (!valid) {
            res.status(401).json({ error: 'Invalid email or password' });
            return;
        }

        const tokens = generateTokens({ id: user.id, email: user.email, role: user.role });

        res.json({
            user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name, verification_status: user.verification_status },
            session: { access_token: tokens.accessToken, refresh_token: tokens.refreshToken }
        });
    } catch (err: any) {
        console.error('[Auth] Login error:', err.message);
        res.status(500).json({ error: 'Login failed' });
    }
});

// POST /api/auth/logout
router.post('/logout', (_req: AuthRequest, res: Response) => {
    // JWT is stateless - client just discards the token
    res.json({ message: 'Logged out successfully' });
});

// GET /api/auth/session - Validate token and return user info
router.get('/session', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            'SELECT id, email, role, full_name, verification_status FROM profiles WHERE id = $1',
            [req.user!.id]
        );

        if (result.rows.length === 0) {
            res.status(404).json({ error: 'User not found' });
            return;
        }

        res.json({ user: result.rows[0] });
    } catch (err: any) {
        console.error('[Auth] Session check error:', err.message);
        res.status(500).json({ error: 'Session check failed' });
    }
});

// GET /api/auth/user - Get current user (same as session but named for mobile compat)
router.get('/user', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const result = await pool.query(
            'SELECT id, email, role, full_name, verification_status FROM profiles WHERE id = $1',
            [req.user!.id]
        );

        if (result.rows.length === 0) {
            res.status(404).json({ error: 'User not found' });
            return;
        }

        res.json({ user: result.rows[0] });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to get user' });
    }
});

// POST /api/auth/refresh
router.post('/refresh', async (req: AuthRequest, res: Response) => {
    try {
        const { refresh_token } = req.body;
        if (!refresh_token) {
            res.status(400).json({ error: 'Refresh token required' });
            return;
        }

        const decoded = jwt.verify(
            refresh_token,
            process.env.JWT_REFRESH_SECRET || 'change-this-to-another-secure-random-string'
        ) as { id: string; type: string };

        if (decoded.type !== 'refresh') {
            res.status(401).json({ error: 'Invalid refresh token' });
            return;
        }

        const result = await pool.query(
            'SELECT id, email, role FROM profiles WHERE id = $1',
            [decoded.id]
        );

        if (result.rows.length === 0) {
            res.status(404).json({ error: 'User not found' });
            return;
        }

        const user = result.rows[0];
        const tokens = generateTokens({ id: user.id, email: user.email, role: user.role });

        res.json({ session: { access_token: tokens.accessToken, refresh_token: tokens.refreshToken } });
    } catch (err: any) {
        res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
});
// POST /api/consent
router.post('/consent', requireAuth, auditLogger, async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.user!.id;
        const { ip, userAgent } = req.audit!;

        await pool.query(
            `INSERT INTO consent_records 
                (profile_id, consent_type, consent_given, ip_address)
             VALUES ($1, $2, $3, $4)`,
            [userId, 'KYC_DATA_SHARING', true, ip]
        );

        await pool.query(
            `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, new_data)
             VALUES ($1, $2, 'CONSENT_RECORDED', 'consent_records', $3)`,
            [userId, req.user!.role, JSON.stringify({ consent_type: 'KYC_DATA_SHARING', ip, userAgent })]
        );

        res.status(200).json({ success: true, message: 'Consent recorded successfully' });
    } catch (err: any) {
        console.error('[Consent] Error:', err.message);
        res.status(500).json({ success: false, error: 'Failed to record consent' });
    }
});

// POST /api/auth/change-password — logged-in user changes own password
router.post('/change-password', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { current_password, new_password } = req.body;
        if (!current_password || !new_password) {
            res.status(400).json({ error: 'current_password and new_password are required' });
            return;
        }
        if (new_password.length < 8) {
            res.status(400).json({ error: 'New password must be at least 8 characters' });
            return;
        }

        const result = await pool.query(
            'SELECT password_hash FROM profiles WHERE id = $1',
            [req.user!.id]
        );
        if (result.rows.length === 0) { res.status(404).json({ error: 'User not found' }); return; }

        const valid = await bcrypt.compare(current_password, result.rows[0].password_hash || '');
        if (!valid) { res.status(401).json({ error: 'Current password is incorrect' }); return; }

        const newHash = await bcrypt.hash(new_password, 10);
        await pool.query(
            'UPDATE profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2',
            [newHash, req.user!.id]
        );

        res.json({ message: 'Password changed successfully' });
    } catch (err: any) {
        res.status(500).json({ error: 'Failed to change password' });
    }
});

// AUTH-07  POST /api/auth/forgot-password
import crypto from 'crypto';
router.post('/forgot-password', async (req: AuthRequest, res: Response) => {
    try {
        const { email } = req.body;
        if (!email) { res.status(400).json({ error: 'email is required' }); return; }

        const user = await pool.query('SELECT id FROM profiles WHERE email = $1', [email]);
        // Always return 200 to avoid user enumeration.
        if (user.rows.length === 0) { res.json({ message: 'If that email exists, a reset link has been sent.' }); return; }

        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

        // Invalidate any existing tokens for this user first.
        await pool.query('UPDATE password_resets SET used = TRUE WHERE profile_id = $1 AND used = FALSE', [user.rows[0].id]);
        await pool.query(
            'INSERT INTO password_resets (profile_id, token, expires_at) VALUES ($1, $2, $3)',
            [user.rows[0].id, token, expiresAt]
        );

        // Send password reset email via configured SMTP.
        const { sendPasswordResetEmail } = await import('../services/email.service');
        await sendPasswordResetEmail(email, token);

        res.json({ message: 'If that email exists, a reset link has been sent.' });
    } catch (err: any) {
        console.error('[Auth] Forgot password error:', err.message);
        res.status(500).json({ error: 'Failed to process request' });
    }
});

// AUTH-08  POST /api/auth/reset-password
router.post('/reset-password', async (req: AuthRequest, res: Response) => {
    try {
        const { token, new_password } = req.body;
        if (!token || !new_password) { res.status(400).json({ error: 'token and new_password are required' }); return; }
        if (new_password.length < 8) { res.status(400).json({ error: 'Password must be at least 8 characters' }); return; }

        const reset = await pool.query(
            `SELECT * FROM password_resets WHERE token = $1 AND used = FALSE AND expires_at > NOW()`,
            [token]
        );
        if (reset.rows.length === 0) { res.status(400).json({ error: 'Invalid or expired reset token' }); return; }

        const passwordHash = await bcrypt.hash(new_password, 10);
        await pool.query('UPDATE profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2', [passwordHash, reset.rows[0].profile_id]);
        await pool.query('UPDATE password_resets SET used = TRUE WHERE id = $1', [reset.rows[0].id]);

        res.json({ message: 'Password reset successfully' });
    } catch (err: any) {
        console.error('[Auth] Reset password error:', err.message);
        res.status(500).json({ error: 'Failed to reset password' });
    }
});

export default router;
