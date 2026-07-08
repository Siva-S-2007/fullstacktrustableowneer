import * as kycRepo from '../repositories/kyc.repository';
import { AppError } from '../utils/errors';

export async function getKycStatus(userId: string) {
    const profile = await kycRepo.getByUserId(userId);
    if (!profile) throw new AppError('PROFILE_NOT_FOUND', 'Profile not found', 404);
    return {
        kyc_status: profile.kyc_status,
        aadhaar_number_masked: profile.aadhaar_number_masked,
        bank_name: profile.bank_name,
        ifsc_code: profile.ifsc_code,
        occupation_type: profile.occupation_type,
        employment_status: profile.employment_status,
    };
}

export async function submitIdentity(userId: string, aadhaarNo: string) {
    const masked = 'XXXX-XXXX-' + aadhaarNo.slice(-4);
    return await kycRepo.submitIdentity(userId, { aadhaarMasked: masked, pan: '' });
}

export async function submitBanking(userId: string, data: {
    bank_name: string; ifsc_code: string; account_type: string; account_number: string;
}) {
    return await kycRepo.submitBanking(userId, {
        bank_name: data.bank_name,
        ifsc_code: data.ifsc_code,
        account_type: data.account_type,
        bank_account_encrypted: data.account_number,
    });
}

export async function submitProfessional(userId: string, data: {
    occupation_type: string; employment_status: string; monthly_income: number; employer_name?: string;
}) {
    return await kycRepo.submitProfessional(userId, data);
}

export async function completeKyc(userId: string) {
    return await kycRepo.updateKycStatus(userId, 'COMPLETED');
}

// IFSC format: 4 alpha (bank code) + '0' + 6 alphanumeric (branch)
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_REGEX = /^\d{9,18}$/;

// Bank name lookup by IFSC prefix (top Indian banks)
const BANK_CODES: Record<string, string> = {
    SBIN: 'State Bank of India',
    HDFC: 'HDFC Bank',
    ICIC: 'ICICI Bank',
    UTIB: 'Axis Bank',
    KKBK: 'Kotak Mahindra Bank',
    PUNB: 'Punjab National Bank',
    UBIN: 'Union Bank of India',
    BARB: 'Bank of Baroda',
    CNRB: 'Canara Bank',
    IOBA: 'Indian Overseas Bank',
    IDIB: 'Indian Bank',
    BKID: 'Bank of India',
    MAHB: 'Bank of Maharashtra',
    ALLA: 'Allahabad Bank',
    CORP: 'Corporation Bank',
    INDB: 'IndusInd Bank',
    YESB: 'Yes Bank',
    FDRL: 'Federal Bank',
    KARB: 'Karnataka Bank',
    KVBL: 'Karur Vysya Bank',
    SIBL: 'South Indian Bank',
    TMBL: 'Tamilnad Mercantile Bank',
    DCBL: 'DCB Bank',
    RATN: 'RBL Bank',
    IDFB: 'IDFC First Bank',
    AUBL: 'AU Small Finance Bank',
};

export async function verifyBanking(userId: string) {
    const profile = await kycRepo.getByUserId(userId);
    if (!profile) throw new AppError('PROFILE_NOT_FOUND', 'Profile not found', 404);

    if (!profile.ifsc_code || !profile.bank_account_encrypted) {
        throw new AppError('BANKING_NOT_SUBMITTED', 'Banking details must be submitted before verification', 400);
    }

    if (!IFSC_REGEX.test(profile.ifsc_code.toUpperCase())) {
        throw new AppError('INVALID_IFSC', `IFSC code '${profile.ifsc_code}' is not in valid format (e.g. SBIN0001234)`, 400);
    }

    if (!ACCOUNT_REGEX.test(profile.bank_account_encrypted)) {
        throw new AppError('INVALID_ACCOUNT', 'Account number must be 9–18 digits', 400);
    }

    // Derive bank name from IFSC prefix if not already set
    const bankPrefix = profile.ifsc_code.substring(0, 4).toUpperCase();
    const resolvedBankName = profile.bank_name || BANK_CODES[bankPrefix] || 'Unknown Bank';

    const result = await kycRepo.setBankVerified(userId, resolvedBankName);
    return {
        ...result,
        bank_name: resolvedBankName,
        ifsc_code: profile.ifsc_code,
        verification_method: 'PENNY_DROP_MOCK',
        verified_at: new Date().toISOString(),
    };
}

export async function resubmitKyc(userId: string) {
    const profile = await kycRepo.getByUserId(userId);
    if (!profile) throw new AppError('PROFILE_NOT_FOUND', 'Profile not found', 404);
    if (!['FAILED', 'COMPLETED'].includes(profile.kyc_status)) {
        throw new AppError('INVALID_STATE', 'KYC can only be resubmitted after failure or completion review', 400);
    }
    return await kycRepo.updateKycStatus(userId, 'PENDING');
}
