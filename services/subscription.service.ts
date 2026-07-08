import * as subRepo from '../repositories/subscription.repository';
import * as schemeRepo from '../repositories/scheme.repository';
import * as notifService from './notification.service';
import pool from '../config/db';
import { AppError } from '../utils/errors';

export async function submitJoinApplication(userId: string, schemeId: string, io?: any) {
    const scheme = await schemeRepo.getById(schemeId);
    if (!scheme) throw new AppError('SCHEME_NOT_FOUND', 'Scheme not found', 404);
    if (!['ACTIVE', 'ENROLLMENT_OPEN'].includes(scheme.status))
        throw new AppError('SCHEME_NOT_ACTIVE', 'Scheme is not accepting enrollments', 400);

    const existing = await subRepo.checkExistingApplication(userId, schemeId);
    if (existing && ['PENDING', 'ACCEPTED'].includes(existing.status))
        throw new AppError('ALREADY_APPLIED', 'Already applied to this scheme', 409);

    const enrolled = await subRepo.checkExistingEnrollment(userId, schemeId);
    if (enrolled) throw new AppError('ALREADY_APPLIED', 'Already enrolled in this scheme', 409);

    const enrollCount = parseInt(scheme.enrollment_count);
    if (enrollCount >= scheme.members_count)
        throw new AppError('SCHEME_FULL', 'Scheme has no available slots', 400);

    const app = await subRepo.createApplication(userId, schemeId);

    const ownerResult = await pool.query('SELECT owner_id FROM schemes WHERE id = $1', [schemeId]);
    const ownerId = ownerResult.rows[0]?.owner_id;
    if (ownerId) {
        const notif = await notifService.createNotification(
            ownerId, 'New Join Request', `New join request for ${scheme.name}`, 'JOIN_REQUEST'
        );
        notifService.pushToSocket(io, ownerId, notif);
    }

    return app;
}

async function generateInstallments(enrollmentId: string, schemeId: string, client: any) {
    const schemeRes = await client.query(
        'SELECT monthly_due, duration_months, start_date FROM schemes WHERE id = $1',
        [schemeId]
    );
    const scheme = schemeRes.rows[0];
    if (!scheme) return;

    const startDate = scheme.start_date ? new Date(scheme.start_date) : new Date();
    const values: any[] = [];
    const placeholders: string[] = [];
    let p = 1;

    for (let i = 1; i <= scheme.duration_months; i++) {
        const dueDate = new Date(startDate);
        dueDate.setMonth(dueDate.getMonth() + (i - 1));
        placeholders.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
        values.push(enrollmentId, schemeId, i, dueDate.toISOString().split('T')[0], scheme.monthly_due);
    }

    await client.query(
        `INSERT INTO installment_schedules (enrollment_id, scheme_id, installment_number, due_date, amount)
         VALUES ${placeholders.join(', ')}
         ON CONFLICT (enrollment_id, installment_number) DO NOTHING`,
        values
    );
}

export async function reviewApplication(appId: string, decision: 'ACCEPT' | 'REJECT', ownerId: string, io?: any) {
    const app = await subRepo.getApplicationById(appId);
    if (!app) throw new AppError('NOT_FOUND', 'Application not found', 404);

    if (decision === 'ACCEPT') {
        const scheme = await schemeRepo.getById(app.scheme_id);
        const enrollCount = parseInt(scheme.enrollment_count);
        if (enrollCount >= scheme.members_count)
            throw new AppError('SCHEME_FULL', 'Scheme has no available slots', 400);

        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const enrollment = await subRepo.createEnrollment(app.scheme_id, app.subscriber_id);
            await generateInstallments(enrollment.id, app.scheme_id, client);
            await subRepo.updateApplicationStatus(appId, 'ACCEPTED', ownerId);
            await client.query('COMMIT');
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }

        const notif = await notifService.createNotification(
            app.subscriber_id, 'Application Accepted', `Your application to ${scheme.name} was accepted!`, 'APP_ACCEPTED'
        );
        notifService.pushToSocket(io, app.subscriber_id, notif);
    } else {
        await subRepo.updateApplicationStatus(appId, 'REJECTED', ownerId);
        const notif = await notifService.createNotification(
            app.subscriber_id, 'Application Rejected', 'Your application was not accepted.', 'APP_REJECTED'
        );
        notifService.pushToSocket(io, app.subscriber_id, notif);
    }

    return { success: true, status: decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED' };
}

export async function getMyEnrollments(userId: string) {
    return await subRepo.getEnrollmentsByUser(userId);
}

export async function getEnrollmentDetail(enrollmentId: string) {
    const enrollment = await subRepo.getEnrollmentById(enrollmentId);
    if (!enrollment) throw new AppError('NOT_FOUND', 'Enrollment not found', 404);
    return enrollment;
}

export async function getMyApplications(userId: string) {
    return await subRepo.getApplicationsByUser(userId);
}

export async function getPendingApplications(schemeId: string) {
    return await subRepo.getApplicationsByScheme(schemeId);
}

export async function getApplicationById(appId: string) {
    const app = await subRepo.getApplicationById(appId);
    if (!app) throw new AppError('NOT_FOUND', 'Application not found', 404);
    return app;
}

export async function withdrawApplication(appId: string, subscriberId: string) {
    const app = await subRepo.getApplicationById(appId);
    if (!app) throw new AppError('NOT_FOUND', 'Application not found', 404);
    if (app.subscriber_id !== subscriberId) throw new AppError('FORBIDDEN', 'Cannot withdraw another user\'s application', 403);
    if (!['PENDING', 'WAITLISTED'].includes(app.status)) {
        throw new AppError('INVALID_STATE', 'Only PENDING or WAITLISTED applications can be withdrawn', 400);
    }
    return await subRepo.updateApplicationStatus(appId, 'WITHDRAWN', subscriberId);
}
