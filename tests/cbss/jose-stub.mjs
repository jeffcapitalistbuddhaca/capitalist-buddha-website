// Test stand-in for the "jose" package (only the claim/free-signup routes are tested; they do not verify tokens).
export async function jwtVerify() { throw new Error("jose stub: token checks are not exercised in these tests"); }
export async function importX509() { throw new Error("jose stub"); }
// Used by lib/firebase-admin.js (imported by functions/api/auth-email.js); not exercised in these tests.
export class SignJWT { constructor() { throw new Error("jose stub"); } }
export async function importPKCS8() { throw new Error("jose stub"); }
