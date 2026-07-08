import { Router, Response } from 'express';
import { AuthRequest, requireAuth } from '../middleware/auth';
import * as subService from '../services/subscription.service';
import { sendError, sendSuccess } from '../utils/errors';

const router = Router();

// POST /api/subscriptions/apply
router.post('/apply', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { scheme_id } = req.body;
        if (!scheme_id) { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'scheme_id required' } }); return; }
        const io = req.app.get('io');
        const data = await subService.submitJoinApplication(req.user!.id, scheme_id, io);
        sendSuccess(res, data, 201);
    } catch (err) { sendError(res, err); }
});

// GET /api/subscriptions/my-applications
router.get('/my-applications', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await subService.getMyApplications(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// GET /api/subscriptions/my-enrollments
router.get('/my-enrollments', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await subService.getMyEnrollments(req.user!.id);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// GET /api/subscriptions/pending?schemeId=
router.get('/pending', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { schemeId } = req.query;
        if (!schemeId) { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'schemeId required' } }); return; }
        const data = await subService.getPendingApplications(schemeId as string);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// PATCH /api/subscriptions/applications/:id/review
router.patch('/applications/:id/review', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const { decision } = req.body;
        if (!['ACCEPT', 'REJECT'].includes(decision)) {
            res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'decision must be ACCEPT or REJECT' } });
            return;
        }
        const io = req.app.get('io');
        const data = await subService.reviewApplication(req.params.id as string, decision as 'ACCEPT' | 'REJECT', req.user!.id as string, io);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// GET /api/subscriptions/applications/:id — get single application detail
router.get('/applications/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await subService.getApplicationById(req.params.id as string);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// PATCH /api/subscriptions/applications/:id/withdraw — subscriber withdraws a pending application
router.patch('/applications/:id/withdraw', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await subService.withdrawApplication(req.params.id as string, req.user!.id as string);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

// GET /api/subscriptions/enrollments/:id
router.get('/enrollments/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
        const data = await subService.getEnrollmentDetail(req.params.id as string);
        sendSuccess(res, data);
    } catch (err) { sendError(res, err); }
});

export default router;
