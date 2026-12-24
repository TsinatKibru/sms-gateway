package com.smsgateway.app

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ClaimedJob(
    val id: String,
    val to: String,
    val body: String,
    val priority: String,
    val simSlot: Int?,
    val expiresAt: String?
)

data class ClaimResponse(
    val job: ClaimedJob?,
    val throttled: Boolean,
    val retryAfterMs: Long,
    val reason: String?
)

data class PairResponse(
    val deviceToken: String,
    val deviceName: String
)

object HubClient {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    fun pairDevice(
        hubUrl: String,
        pairingCode: String,
        fcmToken: String?,
        simSlot: Int
    ): Result<PairResponse> {
        val cleanUrl = hubUrl.trimEnd('/')
        val payload = JSONObject().apply {
            put("pairingCode", pairingCode)
            if (!fcmToken.isNullOrBlank()) put("fcmToken", fcmToken)
            if (simSlot >= 0) put("simSlot", simSlot)
        }

        val req = Request.Builder()
            .url("$cleanUrl/api/device/pair")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .build()

        return runCatching {
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("HTTP ${resp.code}: $text")
                }
                val json = JSONObject(text)
                val deviceObj = json.optJSONObject("device")
                PairResponse(
                    deviceToken = json.getString("deviceToken"),
                    deviceName = deviceObj?.optString("name") ?: "Android Device"
                )
            }
        }
    }

    fun registerDevice(prefs: Prefs, fcmToken: String? = prefs.fcmToken): Result<String> {
        if (!prefs.isConfigured()) {
            return Result.failure(IllegalStateException("Hub URL and Device Token are required"))
        }

        val payload = JSONObject().apply {
            if (!fcmToken.isNullOrBlank()) put("fcmToken", fcmToken)
            if (prefs.simSlot >= 0) put("simSlot", prefs.simSlot)
        }

        val req = Request.Builder()
            .url("${prefs.hubUrl}/api/device/register")
            .header("Authorization", "Bearer ${prefs.deviceToken}")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .build()

        return runCatching {
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("HTTP ${resp.code}: $text")
                }
                text
            }
        }
    }

    fun claimNextJob(prefs: Prefs): Result<ClaimResponse> {
        if (!prefs.isConfigured()) {
            return Result.failure(IllegalStateException("Hub URL and Device Token are required"))
        }

        val req = Request.Builder()
            .url("${prefs.hubUrl}/api/device/jobs/claim")
            .header("Authorization", "Bearer ${prefs.deviceToken}")
            .post("{}".toRequestBody(jsonMediaType))
            .build()

        return runCatching {
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("HTTP ${resp.code}: $text")
                }
                val json = JSONObject(text)
                val jobObj = json.optJSONObject("job")
                val job = jobObj?.let {
                    ClaimedJob(
                        id = it.getString("id"),
                        to = it.getString("to"),
                        body = it.getString("body"),
                        priority = it.optString("priority", "BATCH"),
                        simSlot = if (it.isNull("simSlot")) null else it.getInt("simSlot"),
                        expiresAt = if (it.isNull("expiresAt")) null else it.getString("expiresAt")
                    )
                }
                ClaimResponse(
                    job = job,
                    throttled = json.optBoolean("throttled", false),
                    retryAfterMs = json.optLong("retryAfterMs", 15_000L),
                    reason = if (json.isNull("reason")) null else json.optString("reason")
                )
            }
        }
    }

    fun reportStatus(
        prefs: Prefs,
        jobId: String,
        status: String,
        errorMessage: String? = null
    ): Result<Unit> {
        if (!prefs.isConfigured()) {
            return Result.failure(IllegalStateException("Hub URL and Device Token are required"))
        }

        val payload = JSONObject().apply {
            put("status", status)
            if (!errorMessage.isNullOrBlank()) {
                put("errorMessage", errorMessage.take(500))
            }
        }

        val req = Request.Builder()
            .url("${prefs.hubUrl}/api/device/jobs/$jobId/status")
            .header("Authorization", "Bearer ${prefs.deviceToken}")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .build()

        return runCatching {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val text = resp.body?.string().orEmpty()
                    throw IllegalStateException("HTTP ${resp.code}: $text")
                }
            }
        }
    }
}
