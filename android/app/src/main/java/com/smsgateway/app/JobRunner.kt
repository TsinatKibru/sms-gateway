package com.smsgateway.app

import android.content.Context

data class RunSummary(
    val processed: Int,
    val message: String
)

object JobRunner {
    @Synchronized
    fun claimAndSendLoop(context: Context, maxJobs: Int = 10): RunSummary {
        val prefs = Prefs(context.applicationContext)
        if (!prefs.gatewayEnabled) {
            return RunSummary(0, "Gateway is turned OFF")
        }
        if (!prefs.isConfigured()) {
            return RunSummary(0, "Not configured: set Hub URL and Device Token")
        }

        var processed = 0
        while (processed < maxJobs) {
            val claimResult = HubClient.claimNextJob(prefs)
            val claim = claimResult.getOrElse { err ->
                return RunSummary(processed, "Claim error: ${err.message}")
            }

            val job = claim.job
            if (job == null) {
                val reason = claim.reason ?: "No jobs"
                return RunSummary(processed, "Done ($reason, retryAfter=${claim.retryAfterMs}ms)")
            }

            val sendResult = SmsSender.sendJob(context.applicationContext, prefs, job)
            sendResult.onFailure { err ->
                HubClient.reportStatus(prefs, job.id, "FAILED", err.message)
                return RunSummary(processed, "Send failed for ${job.id}: ${err.message}")
            }
            processed++
        }

        return RunSummary(processed, "Processed $processed jobs")
    }
}
