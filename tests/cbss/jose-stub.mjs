// Test stand-in for the "jose" package. Token checks are off unless a test sets globalThis.__joseVerify(token),
// which returns the decoded payload or throws (e.g. an error with code "ERR_JWT_EXPIRED").
export async function jwtVerify(token) {
  if (typeof globalThis.__joseVerify === "function") return { payload: await globalThis.__joseVerify(token) };
  throw new Error("jose stub: token checks are not exercised in these tests");
}
export async function importX509() { throw new Error("jose stub"); }
// Used by lib/firebase-admin.js (imported by functions/api/auth-email.js); not exercised in these tests.
export class SignJWT { constructor() { throw new Error("jose stub"); } }
export async function importPKCS8() { throw new Error("jose stub"); }
