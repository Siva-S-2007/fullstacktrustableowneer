import nodemailer from 'nodemailer';

function createTransport() {
    return nodemailer.createTransport({
        host:   process.env.SMTP_HOST   || 'smtp.gmail.com',
        port:   parseInt(process.env.SMTP_PORT || '587'),
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
            user: process.env.SMTP_USER || '',
            pass: process.env.SMTP_PASS || '',
        },
    });
}

const FROM = process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@trustable.in';

export async function sendPasswordResetEmail(toEmail: string, token: string): Promise<void> {
    const appUrl = process.env.APP_URL || 'http://localhost:3000';
    const resetLink = `${appUrl}/auth/reset-password?token=${token}`;

    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
        // No SMTP configured — log to console so dev can still test
        console.log(`[Email] Password reset for ${toEmail} — token: ${token}`);
        console.log(`[Email] Reset link: ${resetLink}`);
        return;
    }

    const transport = createTransport();
    await transport.sendMail({
        from: `"Trustable" <${FROM}>`,
        to: toEmail,
        subject: 'Reset your Trustable password',
        text: `Click the link below to reset your password (valid for 1 hour):\n\n${resetLink}\n\nIf you did not request this, ignore this email.`,
        html: `
            <p>Click the link below to reset your Trustable password (valid for <strong>1 hour</strong>):</p>
            <p><a href="${resetLink}">${resetLink}</a></p>
            <p style="color:#888;font-size:12px">If you did not request this, you can safely ignore this email.</p>
        `,
    });
}

export async function sendWelcomeEmail(toEmail: string, fullName: string): Promise<void> {
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return;

    const transport = createTransport();
    await transport.sendMail({
        from: `"Trustable" <${FROM}>`,
        to: toEmail,
        subject: 'Welcome to Trustable',
        text: `Hi ${fullName},\n\nWelcome to Trustable! Your account is ready.\n\nTrustable Team`,
        html: `<p>Hi <strong>${fullName}</strong>,</p><p>Welcome to Trustable! Your account is ready.</p><p>— Trustable Team</p>`,
    });
}
