package com.smsgateway.app

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class GatewayFirebaseService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        val prefs = Prefs(applicationContext)
        prefs.fcmToken = token
        if (prefs.isConfigured()) {
            HubClient.registerDevice(prefs, token)
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val prefs = Prefs(applicationContext)
        android.util.Log.i(
            "SmsGatewayFCM",
            "onMessageReceived data=${message.data} enabled=${prefs.gatewayEnabled} configured=${prefs.isConfigured()}"
        )
        if (!prefs.gatewayEnabled) return
        if (message.data["type"] == "NEW_SMS_JOB") {
            val summary = JobRunner.claimAndSendLoop(applicationContext)
            android.util.Log.i("SmsGatewayFCM", "claimAndSendLoop: $summary")
            if (summary.message.startsWith("Claim error")) {
                PollWorker.enqueueImmediate(applicationContext)
            }
        }
    }
}
