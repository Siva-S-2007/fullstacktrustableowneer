API Documentation

---

1. GET /api/enrollments

Description: Fetch active enrollments of the logged-in user with scheme details.

Headers Required:
Authorization: Bearer <access_token>

Query Params:

- schemeId (optional)
- type (optional)

Success Response (200 OK):

[
  {
    "id": 1,
    "scheme_id": 1,
    "subscriber_id": 1,
    "ticket_number": 101,
    "status": "ACTIVE",
    "profiles": {
      "id": 1,
      "email": "testuser@gmail.com"
    },
    "schemes": {
      "id": 1,
      "name": "Gold Scheme"
    }
  }
]

Error Responses:

- 401 Unauthorized
  { "error": "Invalid or expired token" }

- 500 Internal Server Error
  { "error": "Failed to fetch enrollments" }

---

2. GET /api/enrollments/collection-data

Description: Fetch transaction/payment history for user enrollments.

Headers Required:
Authorization: Bearer <access_token>

Query Params:

- schemeId (optional)
- ownerId (optional)

Success Response (200 OK):

[
  {
    "id": 1,
    "status": "ACTIVE",
    "profiles": {
      "id": 1,
      "email": "testuser@gmail.com"
    },
    "transactions": [
      {
        "id": 1,
        "amount": 500
      }
    ],
    "schemes": {
      "id": 1,
      "name": "Gold Scheme"
    }
  }
]

Error Responses:

- 401 Unauthorized
  { "error": "Invalid or expired token" }

- 500 Internal Server Error
  { "error": "Failed to fetch collection data" }

---

3. GET /api/notifications

**Description:** Fetch user notifications

**Headers:**
Authorization: Bearer <token>

**Query Params:**
unreadOnly (optional): true/false

**Success Response (200 OK):**
[
  {
    "id": 1,
    "recipient_id": 1,
    "title": "Test Notification",
    "body": "This is a test",
    "channel": "IN_APP",
    "read": false
  }
]

**Error Responses:**

401 Unauthorized  
{ "error": "Invalid or expired token" }

500 Internal Server Error  
{ "error": "Failed to fetch notifications" }
# Documents API – eSign & Content Hash

---

## Endpoint

PUT /api/documents/:id/esign

---

## Description

This endpoint allows an authenticated user to electronically sign a document.

It performs the following:
- Generates a SHA-256 hash of the document content
- Creates a unique eSign reference (esign_ref)
- Updates the document status to SIGNED
- Records an audit log entry
- Executes post-sign business logic based on document type

---

## Authentication

Required

Authorization: Bearer <token>

---

## Request

### Path Parameters

| Name | Type   | Required | Description                |
|------|--------|----------|----------------------------|
| id   | number | Yes      | ID of the document to sign |

---

### Request Body

No request body required

---

## Response

### Success (200)

{
  "message": "Document signed successfully",
  "esign_ref": "generated_sha256_hash"
}

---

## Error Responses

| Status | Message                                           |
|--------|--------------------------------------------------|
| 404    | Document not found                               |
| 400    | Attempting to sign an already signed document    |
| 400    | Document not eligible for signing                |
| 404    | File not found                                  |
| 500    | Failed to sign document                         |

---

## Hashing Mechanism

- Algorithm: SHA-256
- Content hash is generated from file data
- eSign reference is generated using:

content_hash + user_id + timestamp + user_ip

This ensures:
- Data integrity
- Unique signature
- Tamper-proof signing

---

## Post-Sign Business Logic

After signing, system performs actions based on document_type:

### SURETY_BOND
- Updates payout status to:
  STEP3_DEED_SIGNED
- If payout does not exist, a new record is created

---

### CHIT_AGREEMENT
- Updates scheme enrollment:
  status = ACTIVE

---

### AUCTION_MINUTES
- Updates auction:
  minutes_signed = true

---

## Audit Logging

Every successful eSign request creates a record in audit_log.

### Fields stored:
- user_id
- action → DOCUMENT_ESIGNED
- entity_type → DOCUMENT
- entity_id (document id)
- ip_address
- created_at

---

## Example Flow

### Step 1: Upload Document
Document ID = 6

---

### Step 2: Insert payout (for SURETY_BOND)

INSERT INTO payouts (document_id, status)
VALUES (6, 'STEP2_AUCTION_DONE');

---

### Step 3: Call eSign API

PUT /api/documents/6/esign  
Authorization: Bearer <token>

---

### Step 4: Verify payout update

SELECT document_id, status  
FROM payouts  
WHERE document_id = 6;

---

### Expected Output

STEP3_DEED_SIGNED

---

## Notes

- Signing allowed only if status is:
  - UPLOADED
  - PENDING_SIGN
- Already signed documents cannot be signed again
- File must exist on server

---

## Summary

- Secure document signing using SHA-256
- Immutable audit logging implemented
- Post-sign workflows triggered automatically
- Production-ready implementation

---
API DOCUMENTATION

1. INTRODUCTION

This document describes the backend API for the system. The API is built using REST principles and supports authentication using JSON Web Tokens (JWT). All protected routes require a valid token.

---

2. BASE URL

http://localhost:3001/api

---

3. AUTHENTICATION

The API uses Bearer Token authentication.
For protected routes, include the token in the request header as shown below:

Authorization: Bearer <access_token>

---

4. API ENDPOINTS

4.1 User Registration

Endpoint: POST /auth/signup

Description: Registers a new user in the system.

Request Body:
{
"email": "test@gmail.com",
"password": "123456",
"full_name": "Test User"
}

Response:
{
"user": {
"id": 1,
"email": "test@gmail.com",
"role": "user",
"full_name": "Test User"
},
"access_token": "JWT_TOKEN"
}

---

4.2 User Login

Endpoint: POST /auth/login

Description: Authenticates the user and returns an access token.

Request Body:
{
"email": "test@gmail.com",
"password": "123456"
}

Response:
{
"access_token": "JWT_TOKEN"
}

---

4.3 Get Current User

Endpoint: GET /auth/user

Description: Retrieves the logged-in user's details.

Headers:
Authorization: Bearer <access_token>

Response:
{
"user": {
"id": 1,
"email": "test@gmail.com",
"role": "user",
"full_name": "Test User",
"verification_status": "VERIFIED"
}
}

---

4.4 Get Payouts

Endpoint: GET /payouts

Description: Retrieves payout details for the authenticated user.

Headers:
Authorization: Bearer <access_token>

Response:
[
{
"id": 1,
"auction_id": 1,
"enrollment_id": 1,
"status": "PENDING",
"prize_utr": null,
"due_date": "2026-04-19T18:30:00.000Z",
"processed_at": null,
"created_at": "2026-04-20T15:06:05.009Z",
"updated_at": "2026-04-20T15:06:05.009Z",
"auctions": {
"auction_number": 1,
"scheme_id": 1
},
"scheme_enrollments": {
"id": 1,
"profiles": {
"full_name": "Test User"
}
}
}
]

---

5. ERROR RESPONSES

400 Bad Request
Returned when request is invalid or missing required fields.

401 Unauthorized
Returned when token is missing or invalid.

500 Internal Server Error
Returned when server encounters an unexpected condition.

---

6. NOTES

- All protected routes require a valid JWT token.
- Tokens must be passed in the Authorization header.
- Ensure backend server is running on port 3001.
- Use tools like Postman to test endpoints.

---

7. CONCLUSION

This API provides secure authentication and data retrieval functionalities for users and payouts. It follows REST standards and ensures proper authorization using JWT tokens.