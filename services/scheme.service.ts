import * as schemeRepo from '../repositories/scheme.repository';
import { AppError } from '../utils/errors';

export async function listSchemes(filters: Record<string, any> = {}) {
    return await schemeRepo.list(filters);
}

export async function getDetail(schemeId: string) {
    const scheme = await schemeRepo.getById(schemeId);
    if (!scheme) throw new AppError('SCHEME_NOT_FOUND', 'Scheme not found', 404);
    return scheme;
}

export async function createScheme(ownerId: string, data: Record<string, any>) {
    if (data.foreman_commission > 7)
        throw new AppError('COMMISSION_TOO_HIGH', 'Commission cannot exceed 7%', 400);
    if (data.members_count !== data.duration_months)
        throw new AppError('MEMBERS_DURATION_MISMATCH', 'Members count must equal duration months', 400);
    return await schemeRepo.create(ownerId, data);
}

export async function updateScheme(schemeId: string, data: Record<string, any>) {
    const scheme = await schemeRepo.getById(schemeId);
    if (!scheme) throw new AppError('SCHEME_NOT_FOUND', 'Scheme not found', 404);
    return await schemeRepo.update(schemeId, data);
}
