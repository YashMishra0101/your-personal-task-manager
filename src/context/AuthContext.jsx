import React, { createContext, useContext, useState, useEffect, useRef } from "react";
import {
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onIdTokenChanged,
  signInWithCustomToken,
} from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  limit,
  updateDoc,
  onSnapshot,
  serverTimestamp,
} from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { getDeviceMetadata } from "../lib/deviceInfo";

import { requestSecurityKeyVerification } from "../lib/securityKey";

const AuthContext = createContext();
const ACTIVE_SESSION_ID_KEY = "activeSessionId";
const ACTIVE_SESSION_USER_KEY = "activeSessionUserId";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const CLIENT_SESSION_ID_KEY = "clientSessionId";

export function useAuth() {
  return useContext(AuthContext);
}

// ---------------------------------------------------------------------------
// Module-level singleton map for session-creation promises.
// Lives OUTSIDE the component so it survives React StrictMode's double-mount.
// Key: clientSessionId  →  Value: Promise<firestoreDocId | null>
// Both racing invocations (StrictMode remount / fast re-render) share the same
// Promise, so exactly one Firestore addDoc is ever executed per tab session.
// ---------------------------------------------------------------------------
const sessionCreationPromises = new Map();

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => auth?.currentUser || null);
  const [loading, setLoading] = useState(() => !!auth);
  const [isSecurityVerified, setIsSecurityVerified] = useState(false);
  const [deviceSessions, setDeviceSessions] = useState([]);
  const [deviceSessionsLoading, setDeviceSessionsLoading] = useState(true);
  const [deduplicatedSessionsCount, setDeduplicatedSessionsCount] = useState(0);
  const [activeSessionId, setActiveSessionId] = useState(
    localStorage.getItem(ACTIVE_SESSION_ID_KEY) || null
  );
  const duplicateCleanupInFlightRef = useRef(false);

  function getStoredActiveSessionId(userId) {
    const sessionId = localStorage.getItem(ACTIVE_SESSION_ID_KEY);
    const sessionUserId = localStorage.getItem(ACTIVE_SESSION_USER_KEY);
    if (!sessionId || (sessionUserId && sessionUserId !== userId)) return null;
    return sessionId;
  }

  function storeActiveSession(userId, sessionId) {
    localStorage.setItem(ACTIVE_SESSION_ID_KEY, sessionId);
    localStorage.setItem(ACTIVE_SESSION_USER_KEY, userId);
    setActiveSessionId(sessionId);
  }

  function clearActiveSession() {
    localStorage.removeItem(ACTIVE_SESSION_ID_KEY);
    localStorage.removeItem(ACTIVE_SESSION_USER_KEY);
    setActiveSessionId(null);
  }

  function timestampToMillis(value) {
    if (!value) return null;
    if (value.toDate) return value.toDate().getTime();
    if (typeof value.seconds === "number") return value.seconds * 1000;

    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }

  function isSessionExpired(session) {
    const expiresAt = timestampToMillis(session.expiresAt);
    return !!expiresAt && expiresAt <= Date.now();
  }

  async function restoreVerifiedSession(user) {
    const storedSessionId = getStoredActiveSessionId(user.uid);
    if (!db || !storedSessionId) {
      // Firebase token verification is independent of device activity tracking.
      return true;
    }

    try {
      const sessionSnap = await getDoc(doc(db, "deviceSessions", storedSessionId));
      if (auth.currentUser !== user) return false;
      if (sessionSnap.exists()) {
        const session = sessionSnap.data();
        const wrongOwner = session.userId !== user.uid;
        const remotelyLoggedOut = session.status !== "active";

        if (wrongOwner || remotelyLoggedOut || isSessionExpired(session)) {
          clearActiveSession();
          return false;
        }
      }

      storeActiveSession(user.uid, storedSessionId);
      return true;
    } catch (error) {
      if (auth.currentUser !== user) return false;
      if (error?.code === "permission-denied") {
        clearActiveSession();
        return false;
      }
      return true;
    }
  }

  function getOrCreateClientSessionId(userId) {
    let existing = sessionStorage.getItem(CLIENT_SESSION_ID_KEY);
    if (existing) return existing;

    const suffix =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    const generated = `${userId}-${suffix}`;
    sessionStorage.setItem(CLIENT_SESSION_ID_KEY, generated);
    return generated;
  }

  async function createDeviceSession(
    user,
    { secondFactorVerified = false } = {}
  ) {
    if (!db || !user) return null;
    if (!secondFactorVerified) return null;

    // Derive the idempotency key for this browser tab session.
    // getOrCreateClientSessionId writes to sessionStorage on first call, so any
    // concurrent caller (e.g. StrictMode's second mount) will read the same key.
    const clientSessionId = getOrCreateClientSessionId(user.uid);

    // If a creation is already in-flight for this clientSessionId (same Promise),
    // piggyback on it instead of launching a second Firestore addDoc.
    if (sessionCreationPromises.has(clientSessionId)) {
      return sessionCreationPromises.get(clientSessionId);
    }

    const promise = (async () => {
      try {
        // Check Firestore: has this tab already created an active session?
        const existingQuery = query(
          collection(db, "deviceSessions"),
          where("userId", "==", user.uid),
          where("clientSessionId", "==", clientSessionId),
          limit(1)
        );
        const existingSnap = await getDocs(existingQuery);

        if (!existingSnap.empty) {
          const existing = existingSnap.docs[0];
          const existingData = existing.data();

          if (existingData.status !== "logged_out") {
            await updateDoc(existing.ref, {
              authenticationState: "fully_authenticated",
              passwordVerified: true,
              securityKeyVerified: true,
              lastSeenAt: serverTimestamp(),
              expiresAt: new Date(Date.now() + SESSION_TTL_MS),
            });
            storeActiveSession(user.uid, existing.id);
            return existing.id;
          }
        }

        // No existing active session — create one
        const metadata = getDeviceMetadata();
        const now = Date.now();
        const expiresAt = new Date(now + SESSION_TTL_MS);
        const sessionKey = `${metadata.deviceType}-${metadata.browser}-${metadata.os}-${now}`;

        const docRef = await addDoc(collection(db, "deviceSessions"), {
          userId: user.uid,
          clientSessionId,
          status: "active",
          authenticationState: "fully_authenticated",
          passwordVerified: true,
          securityKeyVerified: true,
          loginAt: serverTimestamp(),
          clientLoginAt: new Date(),
          lastSeenAt: serverTimestamp(),
          expiresAt,
          logoutAt: null,
          logoutReason: null,
          sessionKey,
          ...metadata,
        });

        storeActiveSession(user.uid, docRef.id);
        return docRef.id;
      } finally {
        // Release the lock so fresh logins after logout start a new promise
        sessionCreationPromises.delete(clientSessionId);
      }
    })();

    sessionCreationPromises.set(clientSessionId, promise);
    return promise;
  }

  async function markSessionLoggedOut(sessionId, reason = "logged_out") {
    if (!db || !sessionId) return;
    try {
      await updateDoc(doc(db, "deviceSessions", sessionId), {
        status: "logged_out",
        logoutAt: serverTimestamp(),
        logoutReason: reason,
        expiresAt: new Date(),
      });
    } catch (error) {
      console.error("Failed to update session status:", error);
    }
  }

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }

    let revision = 0;
    const unsubscribe = onIdTokenChanged(auth, async (user) => {
      const currentRevision = ++revision;
      let verified = false;
      try {
        if (user) {
          const token = await user.getIdTokenResult();
          if (token.signInProvider === "custom" && token.claims.appSecurityVerified === true) {
            verified = await restoreVerifiedSession(user);
            if (!verified && currentRevision === revision && auth.currentUser === user) {
              await signOut(auth);
            }
          }
        } else {
          clearActiveSession();
        }
      } catch {
        // An unavailable or invalid token cannot unlock the app.
      }

      if (currentRevision !== revision || auth.currentUser !== user) return;
      setCurrentUser(user);
      setIsSecurityVerified(verified);
      setLoading(false);
    });

    return () => {
      revision++;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!db || !currentUser || !isSecurityVerified) {
      setDeviceSessions([]);
      setDeviceSessionsLoading(false);
      return;
    }

    setDeviceSessionsLoading(true);
    const sessionsQuery = query(
      collection(db, "deviceSessions"),
      where("userId", "==", currentUser.uid)
    );

    const unsubscribe = onSnapshot(
      sessionsQuery,
      (snapshot) => {
        const sessions = snapshot.docs.map((sessionDoc) => ({
          id: sessionDoc.id,
          ...sessionDoc.data(),
        }));
        setDeviceSessions(sessions);
        setDeviceSessionsLoading(false);
      },
      (error) => {
        console.error("Error loading device sessions:", error);
        setDeviceSessionsLoading(false);
      }
    );

    return unsubscribe;
  }, [currentUser, isSecurityVerified]);

  useEffect(() => {
    if (
      !db ||
      !currentUser ||
      !isSecurityVerified ||
      deviceSessions.length === 0
    ) {
      return;
    }
    if (duplicateCleanupInFlightRef.current) return;

    const activeWithClientId = deviceSessions.filter(
      (session) =>
        session.userId === currentUser.uid &&
        session.status === "active" &&
        session.clientSessionId
    );
    if (activeWithClientId.length < 2) return;

    const byClientSessionId = activeWithClientId.reduce((acc, session) => {
      const key = session.clientSessionId;
      if (!acc[key]) acc[key] = [];
      acc[key].push(session);
      return acc;
    }, {});

    const sessionsToClose = [];

    Object.values(byClientSessionId).forEach((sessions) => {
      if (sessions.length <= 1) return;

      const sortedNewestFirst = [...sessions].sort((a, b) => {
        const aTime = a.lastSeenAt?.toDate
          ? a.lastSeenAt.toDate().getTime()
          : a.clientLoginAt
          ? new Date(a.clientLoginAt).getTime()
          : 0;
        const bTime = b.lastSeenAt?.toDate
          ? b.lastSeenAt.toDate().getTime()
          : b.clientLoginAt
          ? new Date(b.clientLoginAt).getTime()
          : 0;
        return bTime - aTime;
      });

      sessionsToClose.push(...sortedNewestFirst.slice(1));
    });

    if (sessionsToClose.length === 0) return;

    duplicateCleanupInFlightRef.current = true;
    Promise.all(
      sessionsToClose.map((session) =>
        updateDoc(doc(db, "deviceSessions", session.id), {
          status: "logged_out",
          logoutAt: serverTimestamp(),
          logoutReason: "deduplicated_session",
          expiresAt: new Date(),
        })
      )
    )
      .catch((error) => {
        console.error("Failed to cleanup duplicate sessions:", error);
      })
      .then(() => {
        setDeduplicatedSessionsCount((prev) => prev + sessionsToClose.length);
      })
      .finally(() => {
        duplicateCleanupInFlightRef.current = false;
      });
  }, [currentUser, deviceSessions, isSecurityVerified]);

  useEffect(() => {
    if (!db || !currentUser || !isSecurityVerified || !activeSessionId) return;

    const sendHeartbeat = async () => {
      try {
        await updateDoc(doc(db, "deviceSessions", activeSessionId), {
          status: "active",
          lastSeenAt: serverTimestamp(),
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        });
      } catch (error) {
        console.error("Session heartbeat failed:", error);
      }
    };

    sendHeartbeat();

    const heartbeat = setInterval(async () => {
      await sendHeartbeat();
    }, 5 * 60 * 1000);

    const handleVisibility = async () => {
      if (document.visibilityState === "visible") {
        await sendHeartbeat();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [activeSessionId, currentUser, isSecurityVerified]);

  async function login(email, password) {
    if (!auth) {
      throw new Error("Firebase configuration is missing. Cannot log in.");
    }

    try {
      setIsSecurityVerified(false);
      clearActiveSession();
      sessionStorage.removeItem(CLIENT_SESSION_ID_KEY);

      // 1. Authenticate with Firebase
      const userCredential = await signInWithEmailAndPassword(
        auth,
        email,
        password
      );
      setCurrentUser(userCredential.user);
      return userCredential;
    } catch (error) {
      throw new Error("Invalid credentials.", { cause: error });
    }
  }

  async function verifySecurityKey(inputKey) {
    const user = auth?.currentUser;
    if (!user) throw new Error("Sign in before verifying your security key.");

    const { customToken } = await requestSecurityKeyVerification(user, inputKey, "login");
    if (!customToken) throw new Error("Security verification is unavailable.");
    if (auth.currentUser !== user) throw new Error("Your sign-in changed. Please try again.");

    const credential = await signInWithCustomToken(auth, customToken);
    try {
      await createDeviceSession(credential.user, { secondFactorVerified: true });
    } catch (error) {
      console.warn("Could not record device activity:", error.code || error.name);
    }
  }

  async function signup() {
    throw new Error("Sign up is disabled for this personal application.");
  }

  async function resetPassword(email) {
    if (!auth) {
      throw new Error(
        "Firebase configuration is missing. Cannot reset password."
      );
    }
    return sendPasswordResetEmail(auth, email);
  }

  async function logout() {
    if (!auth) return;
    if (activeSessionId) {
      await markSessionLoggedOut(activeSessionId, "manual_logout");
      clearActiveSession();
    }
    sessionStorage.removeItem(CLIENT_SESSION_ID_KEY);
    sessionStorage.removeItem("appLockUnlockedSession");
    localStorage.removeItem("appLockUnlockedUntil");
    localStorage.removeItem("tasks");
    if (currentUser?.uid) {
      localStorage.removeItem(`tasks:${currentUser.uid}`);
    }
    if (typeof window !== "undefined" && "caches" in window) {
      try {
        await Promise.all([
          window.caches.delete("firestore-cache"),
          window.caches.delete("firebase-auth-cache"),
        ]);
      } catch (e) {
        console.warn("Could not clear legacy caches on logout:", e);
      }
    }
    setIsSecurityVerified(false);
    return signOut(auth);
  }

  const sessionsWithCurrentFlag = deviceSessions.map((session) => ({
    ...session,
    isCurrentSession: session.id === activeSessionId,
  }));

  const uniqueActiveDeviceCount = new Set(
    sessionsWithCurrentFlag
      .filter((session) => session.status === "active")
      .map(
        (session) =>
          session.clientSessionId ||
          `${session.userAgent || ""}-${session.deviceType || ""}-${session.browser || ""}-${session.os || ""}`
      )
  ).size;

  const value = {
    currentUser,
    authLoading: loading,
    isSecurityVerified,
    login,
    verifySecurityKey,
    signup,
    logout,
    resetPassword,
    deviceSessions: sessionsWithCurrentFlag,
    deviceSessionsLoading,
    activeSessionCount: uniqueActiveDeviceCount,
    activeSessionId,
    deduplicatedSessionsCount,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
