import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useMemo } from "react";
import { db } from "../lib/firebase";
import {
  collection,
  addDoc,
  onSnapshot,
  query,
  where,
  doc,
  updateDoc,
  deleteDoc,
} from "firebase/firestore";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { useAuth } from "./AuthContext";

const TaskContext = createContext();

export function useTasks() {
  return useContext(TaskContext);
}

export function TaskProvider({ children }) {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [preference, setPreference] = useState(() => localStorage.getItem("theme") || "light");
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const theme = preference === "dark" || (preference === "system" && systemDark) ? "dark" : "light";
  const isOnline = useNetworkStatus();
  const { currentUser } = useAuth();

  useEffect(() => {
    if (preference !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(query.matches);
    query.addEventListener("change", sync);
    sync();
    return () => query.removeEventListener("change", sync);
  }, [preference]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    document.querySelector('meta[name="theme-color"]').content =
      getComputedStyle(root).getPropertyValue(theme === "dark" ? "--background" : "--primary").trim();
  }, [theme]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", next);
    setPreference(next);
  };

  // Load tasks from user-scoped localStorage cache on sign-in
  const taskCacheKey = currentUser?.uid ? `tasks:${currentUser.uid}` : null;

  useEffect(() => {
    if (!taskCacheKey) {
      setTasks([]);
      return;
    }
    const cachedTasks = localStorage.getItem(taskCacheKey);
    if (cachedTasks) {
      try {
        const parsedTasks = JSON.parse(cachedTasks);
        if (Array.isArray(parsedTasks)) {
          setTasks(parsedTasks);
          setLoading(false);
        }
      } catch (e) {
        console.error("Error parsing cached tasks:", e);
      }
    }
  }, [taskCacheKey]);

  // Persist tasks to user-scoped localStorage cache whenever they change
  useEffect(() => {
    if (!taskCacheKey) return;
    if (tasks.length > 0 || !loading) {
      localStorage.setItem(taskCacheKey, JSON.stringify(tasks));
    }
  }, [taskCacheKey, tasks, loading]);

  // Firebase real-time listener (supports legacy tasks without `userId` until backfilled)
  useEffect(() => {
    if (!db) {
      console.warn("Firebase not initialized, using local storage only");
      setLoading(false);
      return;
    }

    if (!currentUser?.uid) {
      setTasks([]);
      setLoading(false);
      return;
    }

    let activeUnsubscribe = null;
    let isCancelled = false;

    const handleSnapshot = (snapshot) => {
      const tasksData = snapshot.docs
        .map((d) => ({
          id: d.id,
          ...d.data(),
        }))
        .filter((t) => !t.userId || t.userId === currentUser.uid);

      tasksData.sort((a, b) => {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return timeB - timeA;
      });
      setTasks(tasksData);
      setLoading(false);

      localStorage.setItem(`tasks:${currentUser.uid}`, JSON.stringify(tasksData));
    };

    const subscribeScoped = () => {
      const scopedQuery = query(
        collection(db, "tasks"),
        where("userId", "==", currentUser.uid)
      );
      activeUnsubscribe = onSnapshot(
        scopedQuery,
        handleSnapshot,
        (error) => {
          console.error("Firebase scoped tasks snapshot error:", error);
          setLoading(false);
        }
      );
    };

    setLoading(true);
    try {
      // Load signed-in tasks including legacy documents that lack a `userId` field.
      // If strict ownership-only Firestore rules reject the unfiltered query, fall
      // back to the `userId`-scoped query automatically.
      activeUnsubscribe = onSnapshot(
        collection(db, "tasks"),
        handleSnapshot,
        (error) => {
          if (error?.code === "permission-denied" && !isCancelled) {
            if (activeUnsubscribe) activeUnsubscribe();
            subscribeScoped();
            return;
          }
          console.error("Firebase snapshot error:", error);
          setLoading(false);
        }
      );
    } catch (e) {
      console.error("Firebase init error:", e);
      setLoading(false);
    }

    return () => {
      isCancelled = true;
      if (activeUnsubscribe) activeUnsubscribe();
    };
  }, [currentUser?.uid]);

  const addTask = async (task) => {
    if (!currentUser?.uid) {
      console.warn("Cannot add task without an authenticated user");
      return;
    }

    const completionPercentage =
      typeof task.completionPercentage === "number"
        ? Math.min(100, Math.max(0, task.completionPercentage))
        : 0;
    const isUnsuccessful = !!task.isUnsuccessful;
    const progressDisabled = task.progressDisabled !== undefined ? !!task.progressDisabled : true;

    const taskPayload = {
      ...task,
      userId: currentUser.uid,
      title: typeof task.title === "string" ? task.title.trim() : "",
      includeLastDay:
        task.includeLastDay !== undefined ? task.includeLastDay : true,
      completionPercentage,
      isUnsuccessful,
      progressDisabled,
      completed: false,
      createdAt: new Date().toISOString(),
    };

    const newTask = {
      ...taskPayload,
      id: `temp-${crypto.randomUUID()}`,
    };

    // Optimistically update UI
    setTasks((prev) => [newTask, ...prev]);

    try {
      if (db && isOnline) {
        const docRef = await addDoc(collection(db, "tasks"), taskPayload);

        // Update with real ID from Firebase
        setTasks((prev) =>
          prev.map((t) =>
            t.id === newTask.id ? { ...t, id: docRef.id } : t
          )
        );
      } else {
        console.log("Offline: Task saved locally");
      }
    } catch (e) {
      console.error("Error adding task to firebase:", e);
      setTasks((prev) => prev.filter((t) => t.id !== newTask.id));
    }
  };

  const toggleTaskCompletion = async (taskId, currentStatus) => {
    if (!currentUser?.uid) return;
    const taskToToggle = tasks.find((t) => t.id === taskId);
    const nextCompletedStatus = !currentStatus;
    const completionPercentage =
      typeof taskToToggle?.completionPercentage === "number"
        ? taskToToggle.completionPercentage
        : 0;
    const isUnsuccessful = !!taskToToggle?.isUnsuccessful;

    const nextCompletionPercentage =
      nextCompletedStatus && !isUnsuccessful && completionPercentage === 0
        ? 100
        : completionPercentage;

    // Stamp completedAt when marking complete; clear it when uncompleting
    const completedAt = nextCompletedStatus ? new Date().toISOString() : null;

    const completionUpdates = {
      completionPercentage: nextCompletionPercentage,
      // Clear unsuccessful flag when reactivating a task
      isUnsuccessful: nextCompletedStatus ? isUnsuccessful : false,
      completedAt,
    };

    // Optimistically update UI
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              completed: nextCompletedStatus,
              ...completionUpdates,
            }
          : t
      )
    );

    try {
      if (db && isOnline) {
        const taskRef = doc(db, "tasks", taskId);
        await updateDoc(taskRef, {
          completed: nextCompletedStatus,
          ...completionUpdates,
        });
      } else {
        console.log("Offline: Task status updated locally");
      }
    } catch (e) {
      console.error("Error updating task:", e);
      // Revert on error
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, completed: currentStatus, isUnsuccessful } : t
        )
      );
    }
  };

  const markTaskOutcome = async (taskId, isSuccessful) => {
    if (!currentUser?.uid) return;
    const taskToToggle = tasks.find((t) => t.id === taskId);
    if (!taskToToggle) return;

    const completionUpdates = {
      completed: true,
      completionPercentage: isSuccessful ? 100 : 0,
      isUnsuccessful: !isSuccessful,
      completedAt: new Date().toISOString(),
    };

    // Optimistically update UI
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId ? { ...t, ...completionUpdates } : t
      )
    );

    try {
      if (db && isOnline) {
        const taskRef = doc(db, "tasks", taskId);
        await updateDoc(taskRef, completionUpdates);
      } else {
        console.log("Offline: Task outcome updated locally");
      }
    } catch (e) {
      console.error("Error updating task outcome:", e);
      // Revert on error
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? taskToToggle : t
        )
      );
    }
  };

  const deleteTask = async (taskId) => {
    if (!currentUser?.uid) return;
    // Store task for potential rollback
    const taskToDelete = tasks.find((t) => t.id === taskId);

    // Optimistically update UI
    setTasks((prev) => prev.filter((t) => t.id !== taskId));

    try {
      if (db && isOnline) {
        const taskRef = doc(db, "tasks", taskId);
        await deleteDoc(taskRef);
      } else {
        console.log("Offline: Task deleted locally");
      }
    } catch (e) {
      console.error("Error deleting task from firebase:", e);
      // Revert on error
      if (taskToDelete) {
        setTasks((prev) => [taskToDelete, ...prev]);
      }
    }
  };

  const updateTask = async (taskId, updates) => {
    if (!currentUser?.uid) return;
    const oldTask = tasks.find((t) => t.id === taskId);
    if (!oldTask) return;

    // Never allow client updates to reassign ownership or creation timestamp.
    const { userId: _ignoredUserId, createdAt: _ignoredCreatedAt, ...safeUpdates } = updates || {};

    // Optimistically update UI
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, ...safeUpdates } : t))
    );

    try {
      if (db && isOnline) {
        const taskRef = doc(db, "tasks", taskId);
        await updateDoc(taskRef, safeUpdates);
      } else {
        console.log("Offline: Task updated locally");
      }
    } catch (e) {
      console.error("Error updating task in firebase:", e);
      // Revert on error
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? oldTask : t))
      );
    }
  };

  const reorderTasks = async (orderedTaskIds) => {
    if (!currentUser?.uid || !orderedTaskIds?.length) return;

    const previousTasks = tasks;
    const orderMap = new Map(
      orderedTaskIds.map((taskId, index) => [taskId, index])
    );

    // Optimistic update for immediate UI response
    setTasks((prev) =>
      prev.map((task) =>
        orderMap.has(task.id)
          ? { ...task, manualOrder: orderMap.get(task.id) }
          : task
      )
    );

    try {
      if (db && isOnline) {
        await Promise.all(
          orderedTaskIds.map((taskId, index) =>
            updateDoc(doc(db, "tasks", taskId), { manualOrder: index })
          )
        );
      } else {
        console.log("Offline: task order updated locally");
      }
    } catch (e) {
      console.error("Error updating task order in firebase:", e);
      setTasks(previousTasks);
    }
  };

  const sortedTasks = useMemo(() => {
    return [...tasks].sort((a, b) => {
      // Use manualOrder only when BOTH tasks have it — that means they were
      // explicitly drag-sorted relative to each other.
      // If only one has manualOrder (e.g. a legacy reorder), fall through to
      // createdAt so newly created tasks (no manualOrder) still appear at top.
      const hasOrderA = Number.isInteger(a.manualOrder);
      const hasOrderB = Number.isInteger(b.manualOrder);

      if (hasOrderA && hasOrderB) return a.manualOrder - b.manualOrder;

      // Fall back to createdAt descending (newest first)
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });
  }, [tasks]);

  const value = {
    tasks: sortedTasks,
    loading,
    addTask,
    toggleTaskCompletion,
    markTaskOutcome,
    deleteTask,
    updateTask,
    reorderTasks,
    theme,
    toggleTheme,
    isOnline,
  };

  return <TaskContext.Provider value={value}>{children}</TaskContext.Provider>;
}