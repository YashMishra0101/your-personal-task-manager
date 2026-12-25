const functions = require("firebase-functions/v1");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const {
    getFirestore,
    FieldValue,
    Timestamp,
} = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const ALARM_TIMEZONE = "Asia/Kolkata";
const ALARM_UTC_OFFSET = "+05:30";
const SESSION_EXPIRE_BATCH_SIZE = 400;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}(:\d{2})?$/;

/**
 * Parse alarm date/time in Asia/Kolkata (IST, no DST) into a Firestore Timestamp.
 * Returns null if the input format or resulting date is invalid.
 */
function parseAlarmTimestamp(dateStr, timeStr) {
    if (typeof dateStr !== "string" || typeof timeStr !== "string") return null;
    if (!DATE_PATTERN.test(dateStr) || !TIME_PATTERN.test(timeStr)) return null;

    const normalizedTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
    const parsed = new Date(`${dateStr}T${normalizedTime}${ALARM_UTC_OFFSET}`);
    if (Number.isNaN(parsed.getTime())) return null;

    return Timestamp.fromDate(parsed);
}

/**
 * Extract a valid bearer token from an HTTP Authorization header.
 */
function extractBearerToken(req) {
    const authHeader = req.get("authorization") || req.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return null;
    const token = authHeader.slice("Bearer ".length).trim();
    return token.length > 0 ? token : null;
}

/**
 * Resolve owning userId for a task document safely across top-level or nested paths.
 */
function resolveTaskUserId(docRef, taskData) {
    if (typeof taskData.userId === "string" && taskData.userId.trim()) {
        return taskData.userId.trim();
    }
    const parentUserDoc = docRef.parent && docRef.parent.parent;
    if (parentUserDoc && typeof parentUserDoc.id === "string" && parentUserDoc.id) {
        return parentUserDoc.id;
    }
    return null;
}

/**
 * Scheduled function that runs every minute to check for due alarms.
 * Note: Uses firebase-functions/v1 explicitly to stay compatible with existing
 * 1st Gen triggers during runtime upgrade to Node.js 22. Plan migration to
 * 2nd Gen (onSchedule) before Node.js 22 EOL (2027-10-31).
 */
exports.checkAlarms = functions.pubsub
    .schedule("* * * * *")
    .timeZone(ALARM_TIMEZONE)
    .onRun(async () => {
        const now = Timestamp.now();
        const db = getFirestore();

        try {
            const tasksSnapshot = await db
                .collectionGroup("tasks")
                .where("alarm.enabled", "==", true)
                .where("alarm.triggered", "==", false)
                .get();

            const notifications = [];

            tasksSnapshot.forEach((docSnap) => {
                const task = docSnap.data();
                if (!task || !task.alarm) return;

                const alarmTimestamp = parseAlarmTimestamp(
                    task.alarm.date,
                    task.alarm.time
                );
                if (!alarmTimestamp) return;

                const timeUntilAlarm = alarmTimestamp.seconds - now.seconds;

                // Trigger if due within the next 60 seconds (or up to 60s overdue on scheduler jitter).
                if (timeUntilAlarm <= 60 && timeUntilAlarm >= -60) {
                    const userId = resolveTaskUserId(docSnap.ref, task);
                    if (!userId) return;

                    notifications.push(
                        sendAlarmNotification(db, userId, task, docSnap.ref)
                    );
                }
            });

            const results = await Promise.all(notifications);
            const sentCount = results.filter(Boolean).length;
            console.log(`Checked alarms. Sent ${sentCount} notifications.`);
            return null;
        } catch (error) {
            console.error("Error checking alarms:", error.code || error.message);
            return null;
        }
    });

/**
 * Atomically claim an alarm inside a transaction before sending FCM notification
 * to avoid duplicate sends across overlapping executions or retries.
 */
async function sendAlarmNotification(db, userId, task, taskRef) {
    try {
        const userDoc = await db.collection("users").doc(userId).get();
        const userData = userDoc.data();
        const fcmToken =
            userData && typeof userData.fcmToken === "string"
                ? userData.fcmToken.trim()
                : "";

        if (!fcmToken) {
            return false;
        }

        const claimed = await db.runTransaction(async (tx) => {
            const freshSnap = await tx.get(taskRef);
            if (!freshSnap.exists) return false;
            const freshAlarm = freshSnap.data()?.alarm;
            if (!freshAlarm || freshAlarm.enabled !== true || freshAlarm.triggered === true) {
                return false;
            }
            tx.update(taskRef, {
                "alarm.triggered": true,
                "alarm.triggeredAt": FieldValue.serverTimestamp(),
            });
            return true;
        });

        if (!claimed) return false;

        const title =
            typeof task.title === "string" && task.title.trim()
                ? task.title.trim().slice(0, 120)
                : "Scheduled Task";

        const message = {
            notification: {
                title: "⏰ Alarm Ringing!",
                body: title,
                icon: "/icon-192.png",
            },
            data: {
                taskId: taskRef.id,
                type: "alarm",
                url: "/",
            },
            token: fcmToken,
            webpush: {
                notification: {
                    requireInteraction: true,
                    tag: `alarm-${taskRef.id}`,
                    vibrate: [200, 100, 200],
                },
            },
        };

        try {
            await getMessaging().send(message);
            console.log(`Sent alarm notification for taskId=${taskRef.id}`);
            return true;
        } catch (sendError) {
            // Reset claim only for transient failures; remove invalid tokens cleanly.
            const code = sendError?.code || "";
            if (
                code === "messaging/registration-token-not-registered" ||
                code === "messaging/invalid-registration-token"
            ) {
                await db.collection("users").doc(userId).update({
                    fcmToken: FieldValue.delete(),
                });
            } else {
                await taskRef.update({
                    "alarm.triggered": false,
                    "alarm.triggeredAt": FieldValue.delete(),
                });
            }
            throw sendError;
        }
    } catch (error) {
        console.error(
            `Error sending notification for taskId=${taskRef.id}:`,
            error.code || error.message
        );
        return false;
    }
}

/**
 * Authenticated HTTP endpoint to send a test alarm notification to the caller's own device.
 * Requires POST and Authorization: Bearer <Firebase ID Token>.
 */
exports.testAlarm = functions.https.onRequest(async (req, res) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "no-store");

    if (req.method !== "POST") {
        res.set("Allow", "POST");
        res.status(405).json({ error: "Method not allowed" });
        return;
    }

    const idToken = extractBearerToken(req);
    if (!idToken) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }

    let decodedToken;
    try {
        decodedToken = await getAuth().verifyIdToken(idToken, true);
    } catch {
        res.status(401).json({ error: "Invalid or expired authentication token" });
        return;
    }

    if (decodedToken.firebase?.sign_in_provider !== "custom" || decodedToken.appSecurityVerified !== true) {
        res.status(403).json({ error: "Security key verification required" });
        return;
    }

    const requestedUserId =
        typeof req.body?.userId === "string"
            ? req.body.userId.trim()
            : typeof req.query?.userId === "string"
            ? req.query.userId.trim()
            : decodedToken.uid;

    if (requestedUserId !== decodedToken.uid) {
        res.status(403).json({ error: "Forbidden" });
        return;
    }

    try {
        const db = getFirestore();
        const userDoc = await db.collection("users").doc(decodedToken.uid).get();
        const userData = userDoc.data();
        const fcmToken =
            userData && typeof userData.fcmToken === "string"
                ? userData.fcmToken.trim()
                : "";

        if (!fcmToken) {
            res.status(404).json({ error: "FCM token not configured for this account" });
            return;
        }

        const message = {
            notification: {
                title: "🧪 Test Alarm",
                body: "This is a test notification from your Task Manager!",
            },
            token: fcmToken,
        };

        await getMessaging().send(message);
        res.status(200).json({ ok: true, message: "Test notification sent" });
    } catch (error) {
        console.error("Error sending test notification:", error.code || error.message);
        res.status(500).json({ error: "Error sending test notification" });
    }
});

/**
 * Marks stale active sessions as expired in chunked batches (max 400 per commit).
 * A session expires if expiresAt <= now and status is still active.
 */
exports.expireInactiveSessions = functions.pubsub
    .schedule("every 15 minutes")
    .timeZone(ALARM_TIMEZONE)
    .onRun(async () => {
        const now = Timestamp.now().toDate();
        const db = getFirestore();
        let totalExpired = 0;

        try {
            while (true) {
                const snapshot = await db
                    .collection("deviceSessions")
                    .where("status", "==", "active")
                    .where("expiresAt", "<=", now)
                    .limit(SESSION_EXPIRE_BATCH_SIZE)
                    .get();

                if (snapshot.empty) break;

                const batch = db.batch();
                snapshot.forEach((sessionDoc) => {
                    batch.update(sessionDoc.ref, {
                        status: "expired",
                        logoutAt: FieldValue.serverTimestamp(),
                        logoutReason: "session_expired",
                    });
                });

                await batch.commit();
                totalExpired += snapshot.size;

                if (snapshot.size < SESSION_EXPIRE_BATCH_SIZE) break;
            }

            console.log(`Expired ${totalExpired} stale active sessions.`);
            return null;
        } catch (error) {
            console.error("Error expiring sessions:", error.code || error.message);
            return null;
        }
    });
