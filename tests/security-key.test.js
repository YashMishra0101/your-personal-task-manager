import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import process from "node:process";
import { test } from "node:test";
import { initializeApp, deleteApp } from "firebase/app";
import {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth,
  signInWithCustomToken, signInWithEmailAndPassword,
} from "firebase/auth";
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, setDoc } from "firebase/firestore";
import handler from "../api/verify-security-key.js";

test("security-key verification gates Firestore access per sign-in", async (t) => {
  const projectId = "demo-personal-task-manager";
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  assert.match(authHost ?? "", /^127\.0\.0\.1:\d+$/);
  assert.match(firestoreHost ?? "", /^127\.0\.0\.1:\d+$/);

  const newClient = (name) => {
    const app = initializeApp({ projectId, apiKey: "demo-key" }, name);
    t.after(() => deleteApp(app));
    const auth = getAuth(app);
    connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
    const db = getFirestore(app);
    connectFirestoreEmulator(db, "127.0.0.1", Number(firestoreHost.split(":")[1]));
    return { auth, db };
  };

  const owner = newClient("owner");
  const other = newClient("other");
  const suffix = Date.now();
  const email = `owner-${suffix}@example.test`;
  const password = "emulator-test-password";
  const { user } = await createUserWithEmailAndPassword(owner.auth, email, password);
  const otherCredential = await createUserWithEmailAndPassword(other.auth, `other-${suffix}@example.test`, password);
  const key = "emulator-only-key";
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.APP_ALLOWED_UID = user.uid;
  process.env.APP_SECURITY_KEY = key;
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    projectId,
    clientEmail: "emulator@example.test",
    privateKey: privateKey.export({ format: "pem", type: "pkcs8" }),
  });

  async function check({ token, key, purpose = "login", method = "POST" } = {}) {
    const response = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; },
    };
    await handler({
      method, body: { key, purpose },
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }, response);
    return response;
  }

  const denied = { code: "permission-denied" };
  const passwordToken = await user.getIdToken();
  const task = doc(owner.db, "tasks", user.uid);
  const data = { userId: user.uid, title: "Emulator test task" };
  await assert.rejects(getDocFromServer(task), denied);
  await assert.rejects(setDoc(task, data), denied);
  assert.equal((await check({ method: "GET" })).code, 405);
  assert.equal((await check({ key })).code, 401);
  assert.equal((await check({ key, token: "invalid" })).code, 401);
  assert.equal((await check({ key, token: await otherCredential.user.getIdToken() })).code, 403);
  assert.equal((await check({ key, token: passwordToken, purpose: "app-lock" })).code, 403);
  const wrongKey = await check({ key: "wrong", token: passwordToken });
  assert.equal(wrongKey.code, 403);
  assert.equal(wrongKey.body.customToken, undefined);

  const result = await check({ key, token: passwordToken });
  assert.equal(result.code, 200, JSON.stringify(result.body));
  assert.equal(result.headers["Cache-Control"], "no-store");
  const verified = await signInWithCustomToken(owner.auth, result.body.customToken);
  const refreshedToken = await verified.user.getIdTokenResult(true);
  assert.equal(refreshedToken.signInProvider, "custom");
  assert.equal(refreshedToken.claims.appSecurityVerified, true);
  await setDoc(task, data);
  assert.deepEqual((await getDocFromServer(task)).data(), data);
  await assert.rejects(setDoc(doc(owner.db, "tasks", "other-owned"), { ...data, userId: otherCredential.user.uid }), denied);
  await assert.rejects(getDocFromServer(doc(owner.db, "security", "key")), denied);
  await assert.rejects(getDocFromServer(doc(owner.db, "securityKeyAttempts", user.uid)), denied);
  assert.equal((await check({ key, token: refreshedToken.token })).code, 403);
  assert.deepEqual((await check({ key, token: refreshedToken.token, purpose: "app-lock" })).body, { verified: true });

  const newLogin = await signInWithEmailAndPassword(owner.auth, email, password);
  const freshToken = await newLogin.user.getIdToken();
  await assert.rejects(getDocFromServer(task), denied);
  await assert.rejects(setDoc(task, data), denied);
  for (let i = 0; i < 7; i++) {
    assert.equal((await check({ key: "wrong", token: freshToken })).code, 403);
  }
  const limited = await check({ key, token: freshToken });
  assert.equal(limited.code, 429);
  assert.ok(Number(limited.headers["Retry-After"]) > 0);
});
