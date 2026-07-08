# Trustable API Documentation

## App Developer 1 — Auth & Consent

---

### 1. GET /api/auth/session

**Purpose:** Validates JWT token and returns logged-in user's profile.
**Auth Required:** Yes (Bearer Token)
**Request:**
GET /api/auth/session
Headers: { Authorization: "Bearer <token>" }
**Success Response (200):**
{
"user": {
"id": "uuid",
"email": "user@example.com",
"role": "SUBSCRIBER",
"full_name": "John Doe",
"verification_status": "PENDING"
}
}
**Error Response (401):**
{ "error": "Unauthorized" }

---

### 2. POST /api/auth/logout

**Purpose:** Instructs frontend to discard the JWT token.
**Auth Required:** No
**Request:**
POST /api/auth/logout
**Success Response (200):**
{ "message": "Logged out successfully" }

---

### 3. POST /api/auth/send-otp

**Purpose:** Generates a 6-digit OTP for mobile login.
**Auth Required:** No
**Request Body:**
{ "mobile_number": "9876543210" }
**Success Response (200):**
{ "success": true, "message": "OTP sent successfully" }
**Error Response (400):**
{ "success": false, "error": "Valid 10-digit mobile number is required" }

---

### 4. POST /api/auth/verify-otp

**Purpose:** Verifies OTP and returns JWT token.
**Auth Required:** No
**Request Body:**
{ "mobile_number": "9876543210", "otp_code": "482910" }
**Success Response (200):**
{
"success": true,
"data": {
"user": {
"id": "uuid",
"phone": "9876543210",
"role": "SUBSCRIBER",
"full_name": null
},
"session": {
"access_token": "eyJ...",
"refresh_token": "eyJ..."
}
}
}
**Error Response (400):**
{ "success": false, "error": "OTP has expired. Please request a new OTP" }

---

### 5. POST /api/consent

**Purpose:** Records user's KYC consent for DPDP Act compliance.
**Auth Required:** Yes (Bearer Token)
**Request:**
POST /api/consent
Headers: { Authorization: "Bearer <token>" }
**Success Response (200):**
{ "success": true, "message": "Consent recorded successfully" }
**Error Response (500):**
{ "success": false, "error": "Failed to record consent" }
Trustable Backend – API Documentation

