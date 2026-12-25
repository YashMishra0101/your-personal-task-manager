import { createHash, timingSafeEqual } from "node:crypto";
import process from "node:process";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

const ATTEMPTS_PER_WINDOW = 10;
const WINDOW_MS = 15 * 60 * 1000;

function getAdminApp(serviceAccountJson) {
  return getApps()[0] ?? initializeApp({
    credential: cert(JSON.parse(serviceAccountJson)),
  });
}

async function reserveAttempt(db, uid) {
  const ref = db.collection("securityKeyAttempts").doc(uid);
  return db.runTransaction(async (transaction) => {
    const now = Date.now();
    const previous = (await transaction.get(ref)).data();
    const windowEnd = previous?.windowEnd?.toMillis();
    const sameWindow = windowEnd > now;
    const attempts = sameWindow ? previous.attempts : 0;
    if (attempts >= ATTEMPTS_PER_WINDOW) return Math.ceil((windowEnd - now) / 1000);

    transaction.set(ref, {
      attempts: attempts + 1,
      windowEnd: Timestamp.fromMillis(sameWindow ? windowEnd : now + WINDOW_MS),
    });
    return 0;
  });
}

export default async function handler(req, res) {
  return verifySecurityKey(req, res, process.env);
}

export async function verifySecurityKey(req, res, env) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "");
  if (!bearer) return res.status(401).json({ error: "Sign in first." });
  const { key, purpose } = req.body ?? {};
  if (!["login", "app-lock"].includes(purpose) || typeof key !== "string" || !key || key.length > 256) {
    return res.status(400).json({ error: "Invalid verification request." });
  }

  const expected = env.APP_SECURITY_KEY;
  const allowedUid = env.APP_ALLOWED_UID;
  const serviceAccountJson = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!expected || expected.length > 256 || !allowedUid || !serviceAccountJson) {
    return res.status(503).json({ error: "Security verification is unavailable." });
  }

  try {
    const app = getAdminApp(serviceAccountJson);
    const auth = getAuth(app);
    let token;
    try {
      token = await auth.verifyIdToken(bearer[1], true);
    } catch {
      return res.status(401).json({ error: "Sign in again to verify your key." });
    }

    const provider = token.firebase?.sign_in_provider;
    const permitted = purpose === "login"
      ? provider === "password"
      : provider === "custom" && token.appSecurityVerified === true;
    if (token.uid !== allowedUid || !permitted) {
      return res.status(403).json({ error: "This session cannot verify a security key." });
    }

    const waitSeconds = await reserveAttempt(getFirestore(app), token.uid);
    if (waitSeconds) {
      res.setHeader("Retry-After", String(waitSeconds));
      return res.status(429).json({ error: "Too many verification attempts. Try again later." });
    }

    const digest = (value) => createHash("sha256").update(value).digest();
    if (!timingSafeEqual(digest(key), digest(expected))) {
      return res.status(403).json({ error: "Invalid security key." });
    }

    // A custom token carries proof for this sign-in without granting it to
    // future password-only sessions for the same Firebase user.
    if (purpose === "login") {
      const customToken = await auth.createCustomToken(token.uid, { appSecurityVerified: true });
      return res.status(200).json({ customToken });
    }
    return res.status(200).json({ verified: true });
  } catch (error) {
    console.error("Security verification service error", error.code || error.name);
    return res.status(503).json({ error: "Security verification is unavailable. Try again later." });
  }
}
