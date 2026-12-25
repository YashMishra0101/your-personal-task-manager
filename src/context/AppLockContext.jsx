import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";
import { deleteApp, initializeApp } from "firebase/app";
import { initializeAuth, inMemoryPersistence, signInWithEmailAndPassword } from "firebase/auth";
import { requestSecurityKeyVerification } from "../lib/securityKey";
import { auth, db } from "../lib/firebase";
import { useAuth } from "./AuthContext";
import { generatePinSalt, hashPin, verifyPin } from "../lib/pinSecurity";

const AppLockContext = createContext();
const APP_LOCK_CACHE_PREFIX = "appLockBootstrap:";

const LOCK_OPTIONS = {
  every_open: { label: "Every app open", ttlMs: 0, useSession: false },
  on_close: { label: "After app/browser close", ttlMs: 0, useSession: true },
  h6: { label: "6 hours", ttlMs: 6 * 60 * 60 * 1000, useSession: false },
  h24: { label: "24 hours", ttlMs: 24 * 60 * 60 * 1000, useSession: false },
  m1: { label: "1 month", ttlMs: 30 * 24 * 60 * 60 * 1000, useSession: false },
  m2: { label: "2 months", ttlMs: 60 * 24 * 60 * 60 * 1000, useSession: false },
  m3: { label: "3 months", ttlMs: 90 * 24 * 60 * 60 * 1000, useSession: false },
};

const UNLOCKED_UNTIL_KEY = "appLockUnlockedUntil";
const SESSION_UNLOCKED_KEY = "appLockUnlockedSession";

function getUnlockedUntilKey(userId) {
  return `${UNLOCKED_UNTIL_KEY}:${userId}`;
}

function getSessionUnlockedKey(userId) {
  return `${SESSION_UNLOCKED_KEY}:${userId}`;
}

function clearUnlockWindow(userId) {
  localStorage.removeItem(UNLOCKED_UNTIL_KEY);
  sessionStorage.removeItem(SESSION_UNLOCKED_KEY);
  if (userId) {
    localStorage.removeItem(getUnlockedUntilKey(userId));
    sessionStorage.removeItem(getSessionUnlockedKey(userId));
  }
}

function getAppLockCacheKey(userId) {
  return `${APP_LOCK_CACHE_PREFIX}${userId}`;
}

function getCachedConfig(userId) {
  if (!userId) return null;

  try {
    const raw = localStorage.getItem(getAppLockCacheKey(userId));
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error("Failed to parse cached app lock config:", error);
    return null;
  }
}

function persistCachedConfig(userId, config) {
  if (!userId) return;

  if (!config) {
    localStorage.removeItem(getAppLockCacheKey(userId));
    return;
  }

  const cacheableConfig = {
    enabled: !!config.enabled,
    lockMode: config.lockMode || "every_open",
    pinLength: config.pinLength || 4,
  };

  localStorage.setItem(getAppLockCacheKey(userId), JSON.stringify(cacheableConfig));
}

function resolveUnlockedState(config, userId) {
  if (!config?.enabled) return true;
  if (!userId) return false;

  const mode = LOCK_OPTIONS[config.lockMode] || LOCK_OPTIONS.every_open;
  if (mode.useSession) {
    return sessionStorage.getItem(getSessionUnlockedKey(userId)) === "1";
  }

  if (mode.ttlMs > 0) {
    const unlockedUntil = Number(localStorage.getItem(getUnlockedUntilKey(userId)) || 0);
    return unlockedUntil > Date.now();
  }

  return false;
}

export function useAppLock() {
  const value = useContext(AppLockContext);
  if (!value) throw new Error("useAppLock must be used inside AppLockProvider");
  return value;
}

export function AppLockProvider({ children }) {
  const { currentUser, isSecurityVerified, authLoading } = useAuth();
  const bootstrapUserId = isSecurityVerified ? currentUser?.uid : null;
  const remoteUserId = bootstrapUserId;
  const lastUserIdRef = useRef(bootstrapUserId);
  const initialCachedConfig = getCachedConfig(bootstrapUserId);
  const [config, setConfig] = useState(initialCachedConfig);
  const [configUserId, setConfigUserId] = useState(bootstrapUserId);
  const [loading, setLoading] = useState(
    () => (authLoading && !bootstrapUserId) || (!!bootstrapUserId && !initialCachedConfig)
  );
  const [isUnlocked, setIsUnlocked] = useState(() =>
    bootstrapUserId
      ? initialCachedConfig
        ? resolveUnlockedState(initialCachedConfig, bootstrapUserId)
        : false
      : true
  );

  const appLockDocRef = useMemo(() => {
    if (!remoteUserId || !db) return null;
    return doc(db, "applock", remoteUserId);
  }, [remoteUserId]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (!bootstrapUserId || !db) {
        if (authLoading && db) {
          setLoading(true);
          return;
        }
        clearUnlockWindow(lastUserIdRef.current);
        lastUserIdRef.current = null;
        setConfig(null);
        setIsUnlocked(true);
        setLoading(false);
        setConfigUserId(null);
        return;
      }

      lastUserIdRef.current = bootstrapUserId;
      const cachedConfig = getCachedConfig(bootstrapUserId);

      if (cachedConfig) {
        setConfig(cachedConfig);
        setIsUnlocked(resolveUnlockedState(cachedConfig, bootstrapUserId));
        setLoading(false);
      } else {
        setConfig(null);
        setIsUnlocked(false);
        setLoading(true);
      }

      if (!remoteUserId || !appLockDocRef) {
        setLoading(false);
        return;
      }

      try {
        const snap = await getDoc(appLockDocRef);
        if (cancelled) return;
        const incoming = snap.exists()
          ? snap.data()
          : {
              enabled: false,
              lockMode: "every_open",
              pinLength: 4,
              pinHash: null,
              pinSalt: null,
            };
        persistCachedConfig(remoteUserId, incoming);
        setConfig(incoming);
        setIsUnlocked(resolveUnlockedState(incoming, remoteUserId));
      } catch (error) {
        console.error("Failed to load app lock config:", error);
      } finally {
        if (!cancelled) {
          setConfigUserId(bootstrapUserId);
          setLoading(false);
        }
      }
    };

    load();
    return () => { cancelled = true; };
  }, [appLockDocRef, authLoading, bootstrapUserId, remoteUserId]);

  const applyUnlockWindow = (lockMode, userId = remoteUserId) => {
    const mode = LOCK_OPTIONS[lockMode] || LOCK_OPTIONS.every_open;
    clearUnlockWindow(userId);
    if (!userId) return;

    if (mode.useSession) {
      sessionStorage.setItem(getSessionUnlockedKey(userId), "1");
      return;
    }

    if (mode.ttlMs > 0) {
      localStorage.setItem(getUnlockedUntilKey(userId), String(Date.now() + mode.ttlMs));
    }
  };

  const verifyIdentity = async ({ method, secret }) => {
    if (!currentUser || !isSecurityVerified || !secret?.trim()) return false;

    if (method === "password") {
      // Check the password in memory without replacing the verified session.
      const verificationApp = initializeApp(auth.app.options, `app-lock-${crypto.randomUUID()}`);
      try {
        const verificationAuth = initializeAuth(verificationApp, { persistence: inMemoryPersistence });
        const { user } = await signInWithEmailAndPassword(verificationAuth, currentUser.email, secret);
        return user.uid === currentUser.uid && auth.currentUser === currentUser;
      } finally {
        await deleteApp(verificationApp);
      }
    }

    if (method === "security_key") {
      const result = await requestSecurityKeyVerification(currentUser, secret.trim(), "app-lock");
      return result.verified === true && auth.currentUser === currentUser;
    }

    return false;
  };
  const setOrUpdatePin = async ({ pin, pinLength, lockMode, enable }) => {
    if (!appLockDocRef || typeof pin !== "string" || !/^\d+$/.test(pin) || ![4, 6, 8].includes(pinLength) || pin.length !== pinLength || !Object.hasOwn(LOCK_OPTIONS, lockMode)) return false;

    const salt = generatePinSalt();
    const pinHash = await hashPin(pin, salt);
    const nextConfig = {
      enabled: !!enable,
      pinLength,
      lockMode,
      pinSalt: salt,
      pinHash,
      updatedAt: serverTimestamp(),
    };

    await setDoc(appLockDocRef, nextConfig, { merge: true });
    persistCachedConfig(remoteUserId, nextConfig);
    setConfig((prev) => ({
      ...(prev || {}),
      ...nextConfig,
    }));
    setIsUnlocked(true);
    applyUnlockWindow(lockMode);
    return true;
  };

  const disableAppLock = async () => {
    if (!appLockDocRef) return false;
    const nextConfig = {
      enabled: false,
      updatedAt: serverTimestamp(),
    };
    await setDoc(appLockDocRef, nextConfig, { merge: true });
    persistCachedConfig(remoteUserId, nextConfig);
    setConfig((prev) => ({
      ...(prev || {}),
      ...nextConfig,
    }));
    setIsUnlocked(true);
    clearUnlockWindow(remoteUserId || lastUserIdRef.current);
    return true;
  };

  const unlockWithPin = async (pin) => {
    if (!config?.enabled || !config?.pinSalt || !config?.pinHash) return false;
    const valid = await verifyPin(pin, config.pinSalt, config.pinHash);
    if (!valid) return false;

    setIsUnlocked(true);
    applyUnlockWindow(config.lockMode);
    return true;
  };

  const lockNow = () => {
    setIsUnlocked(false);
    clearUnlockWindow(remoteUserId || lastUserIdRef.current);
  };

  const configReady = configUserId === bootstrapUserId;
  const value = {
    config: configReady ? config : null,
    loading: !configReady || loading,
    isLocked: configReady && !!config?.enabled && !isUnlocked,
    isUnlocked: configReady && isUnlocked,
    canUnlock: configReady && !!config?.enabled && !!config?.pinSalt && !!config?.pinHash,
    lockOptions: LOCK_OPTIONS,
    verifyIdentity,
    setOrUpdatePin,
    disableAppLock,
    unlockWithPin,
    lockNow,
  };

  return (
    <AppLockContext.Provider value={value}>{children}</AppLockContext.Provider>
  );
}
