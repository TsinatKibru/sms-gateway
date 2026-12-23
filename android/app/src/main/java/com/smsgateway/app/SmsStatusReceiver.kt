package com.smsgateway.app

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.util.concurrent.Executors

class SmsStatusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val jobId = intent.getStringExtra(EXTRA_JOB_ID) ?: return
        val isLastPart = intent.getBooleanExtra(EXTRA_IS_LAST_PART, true)
        if (!isLastPart && resultCode == Activity.RESULT_OK) {
            return
        }

        val pendingResult = goAsync()
        val prefs = Prefs(context.applicationContext)
        val code = resultCode
        val errorCodeExtra = intent.getIntExtra("errorCode", -1)
        val action = intent.action
        android.util.Log.d(
            "SmsGateway",
            "StatusReceiver action=$action jobId=$jobId resultCode=$code errorCodeExtra=$errorCodeExtra"
        )

        executor.execute {
            try {
                when (action) {
                    ACTION_SMS_SENT -> {
                        if (code == Activity.RESULT_OK || (code == 0 && errorCodeExtra <= 0)) {
                            HubClient.reportStatus(prefs, jobId, "SENT")
                        } else {
                            HubClient.reportStatus(
                                prefs,
                                jobId,
                                "FAILED",
                                "SmsManager error code=$code extra=$errorCodeExtra"
                            )
                        }
                    }
                    ACTION_SMS_DELIVERED -> {
                        if (code == Activity.RESULT_OK) {
                            HubClient.reportStatus(prefs, jobId, "DELIVERED")
                        }
                        // Ignore non-OK delivery report codes (e.g. 0 when carrier omits delivery PDU)
                    }
                }
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        const val ACTION_SMS_SENT = "com.smsgateway.app.ACTION_SMS_SENT"
        const val ACTION_SMS_DELIVERED = "com.smsgateway.app.ACTION_SMS_DELIVERED"
        const val EXTRA_JOB_ID = "job_id"
        const val EXTRA_IS_LAST_PART = "is_last_part"

        private val executor = Executors.newSingleThreadExecutor()
    }
}
