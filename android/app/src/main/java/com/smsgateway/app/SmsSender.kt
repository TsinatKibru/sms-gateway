package com.smsgateway.app

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import androidx.core.content.ContextCompat

object SmsSender {
    fun sendJob(context: Context, prefs: Prefs, job: ClaimedJob): Result<Unit> {
        if (prefs.hasSentJob(job.id)) {
            return Result.success(Unit)
        }

        if (ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return Result.failure(SecurityException("SEND_SMS permission not granted"))
        }

        val smsManager = resolveSmsManager(context, job.simSlot ?: prefs.simSlot)
        android.util.Log.d(
            "SmsGateway",
            "Sending job=${job.id} to=${job.to} simSlot=${job.simSlot ?: prefs.simSlot} subId=${smsManager.subscriptionId}"
        )
        val parts = smsManager.divideMessage(job.body)

        prefs.markJobSent(job.id)

        val sentIntents = ArrayList<PendingIntent>(parts.size)
        val deliveredIntents = ArrayList<PendingIntent>(parts.size)

        for (index in parts.indices) {
            val reqCode = (job.id.hashCode() * 31) + index
            val sentIntent = Intent(context, SmsStatusReceiver::class.java).apply {
                action = SmsStatusReceiver.ACTION_SMS_SENT
                putExtra(SmsStatusReceiver.EXTRA_JOB_ID, job.id)
                putExtra(SmsStatusReceiver.EXTRA_IS_LAST_PART, index == parts.lastIndex)
            }
            val deliveredIntent = Intent(context, SmsStatusReceiver::class.java).apply {
                action = SmsStatusReceiver.ACTION_SMS_DELIVERED
                putExtra(SmsStatusReceiver.EXTRA_JOB_ID, job.id)
                putExtra(SmsStatusReceiver.EXTRA_IS_LAST_PART, index == parts.lastIndex)
            }

            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            sentIntents.add(PendingIntent.getBroadcast(context, reqCode, sentIntent, flags))
            deliveredIntents.add(PendingIntent.getBroadcast(context, reqCode + 10_000, deliveredIntent, flags))
        }

        return runCatching {
            if (parts.size == 1) {
                smsManager.sendTextMessage(
                    job.to,
                    null,
                    job.body,
                    sentIntents[0],
                    deliveredIntents[0]
                )
            } else {
                smsManager.sendMultipartTextMessage(
                    job.to,
                    null,
                    parts,
                    sentIntents,
                    deliveredIntents
                )
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveSmsManager(context: Context, simSlot: Int): SmsManager {
        if (simSlot >= 0 && ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_PHONE_STATE
            ) == PackageManager.PERMISSION_GRANTED
        ) {
            val subManager = context.getSystemService(SubscriptionManager::class.java)
            val subInfo = subManager?.activeSubscriptionInfoList
                ?.firstOrNull { it.simSlotIndex == simSlot }
            if (subInfo != null) {
                return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    context.getSystemService(SmsManager::class.java)
                        .createForSubscriptionId(subInfo.subscriptionId)
                } else {
                    SmsManager.getSmsManagerForSubscriptionId(subInfo.subscriptionId)
                }
            }
        }

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(SmsManager::class.java)
        } else {
            SmsManager.getDefault()
        }
    }
}
