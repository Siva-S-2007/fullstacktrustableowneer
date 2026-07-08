export const SUBSCRIPTION_STATUS = {
    PENDING: 'PENDING',
    ACTIVE: 'ACTIVE',
    LATE: 'LATE',
    DEFAULT: 'DEFAULT',
    PRIZED: 'PRIZED',
    TRANSFERRED: 'TRANSFERRED',
    COMPLETED: 'COMPLETED',
} as const;

export const AUCTION_STATUS = {
    SCHEDULED: 'SCHEDULED',
    OPEN: 'OPEN',
    CLOSED: 'CLOSED',
    EVALUATING: 'EVALUATING',
    COMPLETED: 'COMPLETED',
    CANCELLED: 'CANCELLED',
} as const;

export const USER_STATUS = {
    PENDING: 'PENDING',
    ACTIVE: 'ACTIVE',
    SUSPENDED: 'SUSPENDED',
    BLOCKED: 'BLOCKED',
} as const;

export const KYC_STATUS = {
    PENDING: 'PENDING',
    IN_PROGRESS: 'IN_PROGRESS',
    VERIFIED: 'VERIFIED',
    REJECTED: 'REJECTED',
    EXPIRED: 'EXPIRED',
} as const;

export const SCHEME_STATUS = {
    DRAFT: 'DRAFT',
    PENDING_APPROVAL: 'PENDING_APPROVAL',
    APPROVED: 'APPROVED',
    ACTIVE: 'ACTIVE',
    COMPLETED: 'COMPLETED',
    CANCELLED: 'CANCELLED',
} as const;

export const APPLICATION_STATUS = {
    PENDING: 'PENDING',
    ACCEPTED: 'ACCEPTED',
    REJECTED: 'REJECTED',
    WITHDRAWN: 'WITHDRAWN',
} as const;

export const PAYMENT_STATUS = {
    INITIATED: 'INITIATED',
    PENDING: 'PENDING',
    SUCCESS: 'SUCCESS',
    FAILED: 'FAILED',
    REFUNDED: 'REFUNDED',
} as const;

export const PAYOUT_STATUS = {
    PENDING_DOCUMENTS: 'PENDING_DOCUMENTS',
    PENDING_ESIGN: 'PENDING_ESIGN',
    PENDING_OWNER_REVIEW: 'PENDING_OWNER_REVIEW',
    PROCESSING: 'PROCESSING',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
} as const;

export const ROLE = {
    SUBSCRIBER: 'SUBSCRIBER',
    OWNER: 'OWNER',
    ADMIN: 'ADMIN',
} as const;

export const OTP_PURPOSE = {
    LOGIN: 'LOGIN',
    REGISTRATION: 'REGISTRATION',
    AADHAAR_ESIGN: 'AADHAAR_ESIGN',
    PASSWORD_RESET: 'PASSWORD_RESET',
} as const;

export const STORAGE_MODE = {
    S3:    'S3',
    LOCAL: 'LOCAL',
} as const;

export const EKYC_PROVIDER = {
    IDFY:       'IDFY',
    CAMS:       'CAMS',
    DIGILOCKER: 'DIGILOCKER',
    MOCK:       'MOCK',
} as const;

export const ESIGN_PROVIDER = {
    DIGIO:   'DIGIO',
    EMUDHRA: 'EMUDHRA',
    NSDL:    'NSDL',
    MOCK:    'MOCK',
} as const;

export const CREDIT_PROVIDER = {
    CIBIL:    'CIBIL',
    EXPERIAN: 'EXPERIAN',
    NONE:     'NONE',
} as const;

export const NOTICE_TYPE = {
    DEFAULT:      'DEFAULT',       // Sec 32 CFA — 14-day cure notice
    SUBSTITUTION: 'SUBSTITUTION',  // Sec 32 CFA — substitution order
    AUCTION:      'AUCTION',       // Sec 27 CFA — 7-day auction notice
} as const;

export const ErrorCodes = {
    INVALID_CREDENTIALS: { status: 401, message: 'Invalid email or password' },
    OTP_EXPIRED: { status: 400, message: 'OTP has expired' },
    OTP_INVALID: { status: 400, message: 'Invalid OTP code' },
    OTP_LOCKED: { status: 429, message: 'Too many OTP attempts' },
    NO_TOKEN: { status: 401, message: 'No authentication token' },
    INVALID_TOKEN: { status: 401, message: 'Invalid or expired token' },
    FORBIDDEN: { status: 403, message: 'Access denied' },
    USER_NOT_FOUND: { status: 404, message: 'User not found' },
    MOBILE_ALREADY_EXISTS: { status: 409, message: 'Mobile number already registered' },
    EMAIL_ALREADY_EXISTS: { status: 409, message: 'Email already registered' },
    KYC_NOT_VERIFIED: { status: 400, message: 'Complete KYC before this action' },
    SCHEME_NOT_FOUND: { status: 404, message: 'Scheme not found' },
    SCHEME_NOT_ACTIVE: { status: 400, message: 'Scheme is not active' },
    SCHEME_FULL: { status: 400, message: 'Scheme has no available slots' },
    ALREADY_APPLIED: { status: 409, message: 'Already applied to this scheme' },
    PROFILE_NOT_FOUND: { status: 404, message: 'Profile not found' },
    COMMISSION_TOO_HIGH: { status: 400, message: 'Commission cannot exceed 5%' },
    MEMBERS_DURATION_MISMATCH: { status: 400, message: 'Members count must equal duration months' },
} as const;
