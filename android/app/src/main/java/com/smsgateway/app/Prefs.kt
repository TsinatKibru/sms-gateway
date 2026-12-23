package com.smsgateway.app

import android.content.Context
import android.content.SharedPreferences

class Prefs(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("sms_gateway_prefs", Context.MODE_PRIVATE)

    var hubUrl: String
        get() = prefs.getString("hub_url", DEFAULT_HUB_URL) ?: DEFAULT_HUB_URL
        set(value) = prefs.edit().putString("hub_url", value.trimEnd('/').ifBlank { DEFAULT_HUB_URL }).apply()

    companion object {
        const val DEFAULT_HUB_URL = "https://sms-gateway-hub.vercel.app"
    }

    var deviceToken: String
        get() = prefs.getString("device_token", "") ?: ""
        set(value) = prefs.edit().putString("device_token", value.trim()).apply()

    var simSlot: Int
        get() = prefs.getInt("sim_slot", -1)
        set(value) = prefs.edit().putInt("sim_slot", value).apply()

    var pollingEnabled: Boolean
        get() = prefs.getBoolean("polling_enabled", true)
        set(value) = prefs.edit().putBoolean("polling_enabled", value).apply()

    var gatewayEnabled: Boolean
        get() = prefs.getBoolean("gateway_enabled", true)
        set(value) = prefs.edit().putBoolean("gateway_enabled", value).apply()

    var fcmToken: String?
        get() = prefs.getString("fcm_token", null)
        set(value) = prefs.edit().putString("fcm_token", value).apply()

    fun isConfigured(): Boolean = hubUrl.isNotBlank() && deviceToken.isNotBlank()

    @Synchronized
    fun hasSentJob(jobId: String): Boolean {
        val set = prefs.getStringSet("sent_job_ids", emptySet()) ?: emptySet()
        return set.contains(jobId)
    }

    @Synchronized
    fun markJobSent(jobId: String) {
        val current = (prefs.getStringSet("sent_job_ids", emptySet()) ?: emptySet()).toMutableList()
        if (!current.contains(jobId)) {
            current.add(jobId)
            if (current.size > 200) {
                current.removeAt(0)
            }
            prefs.edit().putStringSet("sent_job_ids", current.toSet()).apply()
        }
    }
}
