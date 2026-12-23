import admin from "firebase-admin";

let initialized = false;

function getMessaging(): admin.messaging.Messaging | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawJson) return null;

  if (!initialized) {
    if (admin.apps.length === 0) {
      const serviceAccount = JSON.parse(rawJson) as admin.ServiceAccount;
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    }
    initialized = true;
  }
  return admin.messaging();
}

export async function sendWakeupPush(
  fcmTokens: string[],
  payload: { jobId: string; priority: "OTP" | "BATCH" }
): Promise<{ sent: number; failed: number; skipped: boolean }> {
  if (fcmTokens.length === 0) {
    return { sent: 0, failed: 0, skipped: true };
  }

  const messaging = getMessaging();
  if (!messaging) {
    return { sent: 0, failed: 0, skipped: true };
  }

  const response = await messaging.sendEachForMulticast({
    tokens: fcmTokens,
    android: {
      priority: "high",
      ttl: payload.priority === "OTP" ? 180_000 : 3_600_000,
    },
    data: {
      type: "NEW_SMS_JOB",
      jobId: payload.jobId,
      priority: payload.priority,
    },
  });

  return {
    sent: response.successCount,
    failed: response.failureCount,
    skipped: false,
  };
}
