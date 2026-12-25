import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { db } from "../lib/firebase";
import {
  collection,
  addDoc,
  onSnapshot,
  query,
  doc,
  updateDoc,
  deleteDoc,
  where,
} from "firebase/firestore";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { useAuth } from "./AuthContext";

const StopwatchContext = createContext();

export function useStopwatch() {
  return useContext(StopwatchContext);
}

/**
 * Computes the total elapsed milliseconds for a stopwatch entry.
 * Accounts for all completed laps plus any currently-running lap.
 */
function computeElapsed(entry) {
  let total = Number.isFinite(entry.accumulatedMs) ? Math.max(0, entry.accumulatedMs) : 0;
  if (entry.status === "running" && entry.lapStartedAt) {
    const lapStart = new Date(entry.lapStartedAt).getTime();
    if (!Number.isNaN(lapStart)) {
      total += Math.max(0, Date.now() - lapStart);
    }
  }
  return total;
}

const VALID_OUTCOMES = new Set(["completed", "not_completed"]);

export function StopwatchProvider({ children }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const isOnline = useNetworkStatus();
  const { currentUser } = useAuth();
  const tickRef = useRef(null);
  const [, forceRender] = useState(0);

  // Tick every second so running timers update on screen
  useEffect(() => {
    const hasRunning = entries.some((e) => e.status === "running");
    if (hasRunning) {
      tickRef.current = setInterval(() => forceRender((n) => n + 1), 1000);
    } else {
      clearInterval(tickRef.current);
    }
    return () => clearInterval(tickRef.current);
  }, [entries]);

  // Firebase real-time listener
  useEffect(() => {
    if (!db || !currentUser) {
      if (!currentUser) {
        // Clear the previous user's entries when the listener is removed.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setEntries([]);
        setLoading(false);
      }
      return;
    }

    try {
      const q = query(
        collection(db, "stopwatches"),
        where("userId", "==", currentUser.uid)
      );

      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const data = snapshot.docs.map((d) => ({
            id: d.id,
            ...d.data(),
          }));

          // Sort: running first, then paused, then stopped — within each group newest first
          data.sort((a, b) => {
            const statusOrder = { running: 0, paused: 1, stopped: 2 };
            const oa = statusOrder[a.status] ?? 3;
            const ob = statusOrder[b.status] ?? 3;
            if (oa !== ob) return oa - ob;
            return new Date(b.createdAt) - new Date(a.createdAt);
          });

          setEntries(data);
          setLoading(false);
        },
        (error) => {
          console.error("Stopwatch snapshot error:", error);
          setLoading(false);
        }
      );
      return unsubscribe;
    } catch (e) {
      console.error("Stopwatch init error:", e);
      setLoading(false);
    }
  }, [currentUser]);

  // ─── CRUD Operations ───

  /** A stopwatch saved for later is paused with no recorded laps. */
  const createStopwatch = useCallback(
    async (label = "", startImmediately = true) => {
      if (!currentUser) throw new Error("Sign in to create a stopwatch");

      const normalizedLabel =
        typeof label === "string" ? label.trim().slice(0, 60) : "";
      const now = new Date().toISOString();
      const entry = {
        userId: currentUser.uid,
        label: normalizedLabel || "Untitled Timer",
        status: startImmediately ? "running" : "paused",
        outcome: null, // null | "completed" | "not_completed"
        accumulatedMs: 0,
        lapStartedAt: startImmediately ? now : null,
        laps: [], // Array of { startedAt, endedAt, durationMs }
        createdAt: now,
        stoppedAt: null,
      };

      if (db && isOnline) {
        // The listener includes pending writes with their permanent document IDs.
        await addDoc(collection(db, "stopwatches"), entry);
      } else {
        const id = `temp-${crypto.randomUUID()}`;
        setEntries((prev) => [{ ...entry, id }, ...prev]);
      }
    },
    [currentUser, isOnline]
  );

  /** Pause a running stopwatch */
  const pauseStopwatch = useCallback(
    async (id) => {
      if (!currentUser?.uid) return;
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.status !== "running") return;

      const now = new Date().toISOString();
      const lapStart = entry.lapStartedAt ? new Date(entry.lapStartedAt).getTime() : NaN;
      const lapDuration = Number.isNaN(lapStart) ? 0 : Math.max(0, Date.now() - lapStart);
      const baseMs = Number.isFinite(entry.accumulatedMs) ? Math.max(0, entry.accumulatedMs) : 0;
      const newAccumulated = baseMs + lapDuration;

      const newLap = {
        startedAt: entry.lapStartedAt || now,
        endedAt: now,
        durationMs: lapDuration,
      };

      const updates = {
        status: "paused",
        accumulatedMs: newAccumulated,
        lapStartedAt: null,
        laps: [...(Array.isArray(entry.laps) ? entry.laps : []), newLap],
      };

      // Optimistic
      setEntries((prev) =>
        prev.map((e) => (e.id === id ? { ...e, ...updates } : e))
      );

      try {
        if (db && isOnline) {
          await updateDoc(doc(db, "stopwatches", id), updates);
        }
      } catch (e) {
        console.error("Error pausing stopwatch:", e);
        setEntries((prev) => prev.map((item) => (item.id === id ? entry : item)));
      }
    },
    [currentUser?.uid, entries, isOnline]
  );

  /** Resume a paused stopwatch */
  const resumeStopwatch = useCallback(
    async (id) => {
      if (!currentUser?.uid) return;
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.status !== "paused") return;

      const now = new Date().toISOString();
      const updates = {
        status: "running",
        lapStartedAt: now,
      };

      // Optimistic
      setEntries((prev) =>
        prev.map((e) => (e.id === id ? { ...e, ...updates } : e))
      );

      try {
        if (db && isOnline) {
          await updateDoc(doc(db, "stopwatches", id), updates);
        }
      } catch (e) {
        console.error("Error resuming stopwatch:", e);
        setEntries((prev) => prev.map((item) => (item.id === id ? entry : item)));
      }
    },
    [currentUser?.uid, entries, isOnline]
  );

  /** Stop (finish) a stopwatch — saves final elapsed time and session outcome */
  const stopStopwatch = useCallback(
    async (id, outcome = null) => {
      if (!currentUser?.uid) return;
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.status === "stopped") return;

      const safeOutcome = VALID_OUTCOMES.has(outcome) ? outcome : null;
      const now = new Date().toISOString();
      let newAccumulated = Number.isFinite(entry.accumulatedMs)
        ? Math.max(0, entry.accumulatedMs)
        : 0;
      const newLaps = [...(Array.isArray(entry.laps) ? entry.laps : [])];

      // If it was running, close the current lap
      if (entry.status === "running" && entry.lapStartedAt) {
        const lapStart = new Date(entry.lapStartedAt).getTime();
        const lapDuration = Number.isNaN(lapStart) ? 0 : Math.max(0, Date.now() - lapStart);
        newAccumulated += lapDuration;
        newLaps.push({
          startedAt: entry.lapStartedAt,
          endedAt: now,
          durationMs: lapDuration,
        });
      }

      const updates = {
        status: "stopped",
        outcome: safeOutcome,
        accumulatedMs: newAccumulated,
        lapStartedAt: null,
        laps: newLaps,
        stoppedAt: now,
      };

      // Optimistic
      setEntries((prev) =>
        prev.map((e) => (e.id === id ? { ...e, ...updates } : e))
      );

      try {
        if (db && isOnline) {
          await updateDoc(doc(db, "stopwatches", id), updates);
        }
      } catch (e) {
        console.error("Error stopping stopwatch:", e);
        setEntries((prev) => prev.map((item) => (item.id === id ? entry : item)));
      }
    },
    [currentUser?.uid, entries, isOnline]
  );

  /** Restore a stopped stopwatch back to Active (paused) from where it stopped */
  const restoreStopwatch = useCallback(
    async (id) => {
      if (!currentUser?.uid) return;
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.status !== "stopped") return;

      const updates = {
        status: "paused",
        outcome: null,
        lapStartedAt: null,
        stoppedAt: null,
      };

      // Optimistic
      setEntries((prev) =>
        prev.map((e) => (e.id === id ? { ...e, ...updates } : e))
      );

      try {
        if (db && isOnline) {
          await updateDoc(doc(db, "stopwatches", id), updates);
        }
      } catch (e) {
        console.error("Error restoring stopwatch:", e);
        setEntries((prev) => prev.map((item) => (item.id === id ? entry : item)));
      }
    },
    [currentUser?.uid, entries, isOnline]
  );

  /** Update the label of a stopwatch */
  const updateLabel = useCallback(
    async (id, newLabel) => {
      if (!currentUser?.uid) return;
      const entry = entries.find((e) => e.id === id);
      const safeLabel =
        typeof newLabel === "string" ? newLabel.trim().slice(0, 60) : "";
      if (!entry || !safeLabel) return;

      setEntries((prev) =>
        prev.map((e) => (e.id === id ? { ...e, label: safeLabel } : e))
      );

      try {
        if (db && isOnline) {
          await updateDoc(doc(db, "stopwatches", id), { label: safeLabel });
        }
      } catch (e) {
        console.error("Error updating label:", e);
        setEntries((prev) => prev.map((item) => (item.id === id ? entry : item)));
      }
    },
    [currentUser?.uid, entries, isOnline]
  );

  /** Delete a stopwatch entry permanently */
  const deleteStopwatch = useCallback(
    async (id) => {
      if (!currentUser?.uid) return;
      const backup = entries.find((e) => e.id === id);
      setEntries((prev) => prev.filter((e) => e.id !== id));

      try {
        if (db && isOnline) {
          await deleteDoc(doc(db, "stopwatches", id));
        }
      } catch (e) {
        console.error("Error deleting stopwatch:", e);
        if (backup) setEntries((prev) => [...prev, backup]);
      }
    },
    [currentUser?.uid, entries, isOnline]
  );

  const value = {
    entries,
    loading,
    computeElapsed,
    createStopwatch,
    pauseStopwatch,
    resumeStopwatch,
    stopStopwatch,
    restoreStopwatch,
    updateLabel,
    deleteStopwatch,
  };

  return (
    <StopwatchContext.Provider value={value}>
      {children}
    </StopwatchContext.Provider>
  );
}
