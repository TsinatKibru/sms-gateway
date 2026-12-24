package com.smsgateway.app

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.telephony.SubscriptionManager
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.android.material.switchmaterial.SwitchMaterial
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private enum class LogLevel { INFO, SUCCESS, ERROR }

    private data class LogEntry(
        val time: String,
        val message: String,
        val level: LogLevel
    )

    private lateinit var prefs: Prefs
    private lateinit var hubUrlInput: EditText
    private lateinit var deviceTokenInput: EditText
    private lateinit var simSpinner: Spinner
    private lateinit var pollingSwitch: SwitchMaterial
    private lateinit var fcmStatusText: TextView
    private lateinit var heroTitleText: TextView
    private lateinit var heroSubText: TextView
    private lateinit var registerStatusText: TextView
    private lateinit var saveRegisterButton: Button
    private lateinit var pollNowButton: Button
    private lateinit var toggleGatewayButton: Button
    private lateinit var logText: TextView
    private lateinit var logPreviewText: TextView

    private lateinit var pageHome: LinearLayout
    private lateinit var pageActivity: LinearLayout
    private lateinit var pageConnect: LinearLayout
    private lateinit var pageSettings: LinearLayout
    private lateinit var bottomNav: BottomNavigationView

    private val simOptions = mutableListOf<Pair<Int, String>>()
    private val logEntries = mutableListOf<LogEntry>()
    private val timeFormat = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        loadSimOptions()
        appendLog("Permissions updated.", LogLevel.INFO)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val rootContainer = findViewById<View>(R.id.rootContainer)
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(insets.left, insets.top, insets.right, 0)
            windowInsets
        }

        prefs = Prefs(this)
        hubUrlInput = findViewById(R.id.hubUrlInput)
        deviceTokenInput = findViewById(R.id.deviceTokenInput)
        simSpinner = findViewById(R.id.simSpinner)
        pollingSwitch = findViewById(R.id.pollingSwitch)
        fcmStatusText = findViewById(R.id.fcmStatusText)
        heroTitleText = findViewById(R.id.heroTitleText)
        heroSubText = findViewById(R.id.heroSubText)
        registerStatusText = findViewById(R.id.registerStatusText)
        saveRegisterButton = findViewById(R.id.saveRegisterButton)
        pollNowButton = findViewById(R.id.pollNowButton)
        toggleGatewayButton = findViewById(R.id.toggleGatewayButton)
        logText = findViewById(R.id.logText)
        logPreviewText = findViewById(R.id.logPreviewText)

        pageHome = findViewById(R.id.pageHome)
        pageActivity = findViewById(R.id.pageActivity)
        pageConnect = findViewById(R.id.pageConnect)
        pageSettings = findViewById(R.id.pageSettings)
        bottomNav = findViewById(R.id.bottomNav)

        bottomNav.setOnItemSelectedListener { item ->
            when (item.itemId) {
                R.id.nav_home -> showPage(pageHome)
                R.id.nav_activity -> showPage(pageActivity)
                R.id.nav_connect -> showPage(pageConnect)
                R.id.nav_settings -> showPage(pageSettings)
            }
            true
        }

        findViewById<Button>(R.id.goConnectButton).setOnClickListener {
            bottomNav.selectedItemId = R.id.nav_connect
        }

        hubUrlInput.setText(prefs.hubUrl)
        deviceTokenInput.setText(prefs.deviceToken)
        pollingSwitch.isChecked = prefs.pollingEnabled

        pollingSwitch.setOnCheckedChangeListener { _, isChecked ->
            prefs.pollingEnabled = isChecked
            PollWorker.schedulePeriodic(this, isChecked)
            appendLog("Background polling ${if (isChecked) "enabled" else "disabled"}.", LogLevel.INFO)
        }

        updateHeroStatus()
        requestNeededPermissions()
        loadSimOptions()
        fetchFcmTokenIfConfigured()

        saveRegisterButton.setOnClickListener { saveAndRegister() }
        findViewById<Button>(R.id.scanQrButton).setOnClickListener { startQrPairingScan() }
        pollNowButton.setOnClickListener { pollNow() }
        toggleGatewayButton.setOnClickListener { toggleGateway() }
        findViewById<Button>(R.id.activityPollButton).setOnClickListener { pollNow() }
    }

    private fun toggleGateway() {
        val next = !prefs.gatewayEnabled
        prefs.gatewayEnabled = next
        PollWorker.schedulePeriodic(this, next && prefs.pollingEnabled)
        updateHeroStatus()
        appendLog(
            if (next) "Gateway turned ON." else "Gateway turned OFF (push & polling paused).",
            if (next) LogLevel.SUCCESS else LogLevel.INFO
        )
    }

    private fun showPage(target: LinearLayout) {
        listOf(pageHome, pageActivity, pageConnect, pageSettings).forEach { view ->
            view.visibility = if (view === target) View.VISIBLE else View.GONE
        }
    }

    private fun updateHeroStatus() {
        val simLabel = if (prefs.simSlot >= 0) "SIM ${prefs.simSlot + 1}" else "Default SIM"
        if (!prefs.gatewayEnabled) {
            heroTitleText.text = "Gateway paused (OFF)"
            heroSubText.text = "Incoming push wakeups and polling are paused."
            toggleGatewayButton.text = "Turn On"
            pollNowButton.isEnabled = false
            fcmStatusText.text = "Paused"
            return
        }
        toggleGatewayButton.text = "Turn Off"
        pollNowButton.isEnabled = true
        fcmStatusText.text = if (FirebaseApp.getApps(this).isEmpty()) "Polling Fallback" else "Instant Push"
        if (prefs.isConfigured()) {
            heroTitleText.text = "Gateway ready"
            heroSubText.text = "${prefs.hubUrl} · $simLabel"
        } else {
            heroTitleText.text = "Setup required"
            heroSubText.text = "Open Connect to enter your Hub URL and Device Token."
        }
    }

    private fun requestNeededPermissions() {
        val needed = mutableListOf(
            Manifest.permission.SEND_SMS,
            Manifest.permission.READ_PHONE_STATE
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val missing = needed.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    private fun loadSimOptions() {
        simOptions.clear()
        simOptions.add(-1 to "Default SIM")

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_PHONE_STATE)
            == PackageManager.PERMISSION_GRANTED
        ) {
            val subManager = getSystemService(SubscriptionManager::class.java)
            subManager?.activeSubscriptionInfoList?.forEach { info ->
                val label = "SIM ${info.simSlotIndex + 1}: ${info.displayName}"
                simOptions.add(info.simSlotIndex to label)
            }
        }

        val adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            simOptions.map { it.second }
        )
        simSpinner.adapter = adapter
        val selectedIdx = simOptions.indexOfFirst { it.first == prefs.simSlot }.coerceAtLeast(0)
        simSpinner.setSelection(selectedIdx)
    }

    private fun fetchFcmTokenIfConfigured() {
        if (FirebaseApp.getApps(this).isEmpty()) {
            fcmStatusText.text = "Polling Fallback"
            appendLog("Firebase not configured; polling fallback active.", LogLevel.INFO)
            return
        }
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { token ->
                prefs.fcmToken = token
                if (prefs.gatewayEnabled) fcmStatusText.text = "Instant Push"
                appendLog("Push channel ready (${token.take(12)}...).", LogLevel.SUCCESS)
            }
            .addOnFailureListener { err ->
                fcmStatusText.text = "Push Unavailable"
                appendLog("Push token unavailable: ${err.message}", LogLevel.ERROR)
            }
    }

    private fun startQrPairingScan() {
        registerStatusText.visibility = View.VISIBLE
        registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.muted))
        registerStatusText.text = "Opening QR scanner..."

        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build()
        val scanner = GmsBarcodeScanning.getClient(this, options)
        scanner.startScan()
            .addOnSuccessListener { barcode ->
                val raw = barcode.rawValue.orEmpty()
                handleScannedPairingQr(raw)
            }
            .addOnCanceledListener {
                registerStatusText.text = "QR scan cancelled."
            }
            .addOnFailureListener { err ->
                registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.red))
                registerStatusText.text = "Scanner unavailable (${err.message}). Enter token manually."
                appendLog("QR scan failed: ${err.message}", LogLevel.ERROR)
            }
    }

    private fun handleScannedPairingQr(raw: String) {
        val parsed = runCatching { JSONObject(raw) }.getOrNull()
        val hubUrl = parsed?.optString("hubUrl")?.trim()?.trimEnd('/') ?: ""
        val pairingCode = parsed?.optString("pairingCode")?.trim() ?: ""
        val deviceName = parsed?.optString("deviceName")?.trim().orEmpty().ifBlank { "SMS Gateway Device" }

        if (hubUrl.isBlank() || pairingCode.isBlank()) {
            registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.red))
            registerStatusText.text = "Invalid pairing QR code."
            return
        }

        val uri = runCatching { Uri.parse(hubUrl) }.getOrNull()
        val host = uri?.host?.lowercase().orEmpty()
        val isLocalDev = uri?.scheme == "http" && (host == "localhost" || host == "127.0.0.1" || host == "10.0.2.2")
        val isHttps = uri?.scheme == "https" && host.isNotBlank()
        if (!isHttps && !isLocalDev) {
            registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.red))
            registerStatusText.text = "Rejected untrusted Hub URL ($hubUrl). HTTPS is required."
            appendLog("Rejected QR with non-HTTPS Hub URL: $hubUrl", LogLevel.ERROR)
            return
        }

        AlertDialog.Builder(this)
            .setTitle("Confirm Device Pairing")
            .setMessage("Pair \"$deviceName\" with:\n$host")
            .setPositiveButton("Pair") { _, _ ->
                redeemPairingCode(hubUrl, pairingCode)
            }
            .setNegativeButton("Cancel") { _, _ ->
                registerStatusText.text = "Pairing cancelled."
            }
            .show()
    }

    private fun redeemPairingCode(hubUrl: String, pairingCode: String) {
        val selectedSim = simOptions.getOrNull(simSpinner.selectedItemPosition)?.first ?: -1
        saveRegisterButton.isEnabled = false
        registerStatusText.visibility = View.VISIBLE
        registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.muted))
        registerStatusText.text = "Exchanging pairing code..."
        appendLog("Exchanging pairing code with $hubUrl...", LogLevel.INFO)

        ioExecutor.execute {
            val result = HubClient.pairDevice(hubUrl, pairingCode, prefs.fcmToken, selectedSim)
            runOnUiThread {
                saveRegisterButton.isEnabled = true
                result.onSuccess { pair ->
                    prefs.hubUrl = hubUrl
                    prefs.deviceToken = pair.deviceToken
                    prefs.simSlot = selectedSim
                    hubUrlInput.setText(prefs.hubUrl)
                    deviceTokenInput.setText(prefs.deviceToken)
                    updateHeroStatus()
                    PollWorker.schedulePeriodic(this, prefs.gatewayEnabled && prefs.pollingEnabled)
                    registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.teal))
                    registerStatusText.text = "Paired \"${pair.deviceName}\" & registered."
                    appendLog("Paired ${pair.deviceName} with $hubUrl", LogLevel.SUCCESS)
                }.onFailure { err ->
                    registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.red))
                    registerStatusText.text = "Pairing failed: ${err.message}"
                    appendLog("Pairing failed: ${err.message}", LogLevel.ERROR)
                }
            }
        }
    }

    private fun saveAndRegister() {
        prefs.hubUrl = hubUrlInput.text.toString()
        prefs.deviceToken = deviceTokenInput.text.toString()
        prefs.simSlot = simOptions.getOrNull(simSpinner.selectedItemPosition)?.first ?: -1
        prefs.pollingEnabled = pollingSwitch.isChecked

        updateHeroStatus()
        PollWorker.schedulePeriodic(this, prefs.pollingEnabled)

        saveRegisterButton.isEnabled = false
        registerStatusText.visibility = View.VISIBLE
        registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.muted))
        registerStatusText.text = "Registering device with Hub..."
        appendLog("Saved settings. Registering device with Hub...", LogLevel.INFO)

        ioExecutor.execute {
            val result = HubClient.registerDevice(prefs)
            runOnUiThread {
                saveRegisterButton.isEnabled = true
                result.onSuccess { resp ->
                    registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.teal))
                    registerStatusText.text = "Connected & registered successfully."
                    appendLog("Registered OK: $resp", LogLevel.SUCCESS)
                }.onFailure { err ->
                    registerStatusText.setTextColor(ContextCompat.getColor(this, R.color.red))
                    registerStatusText.text = "Registration failed: ${err.message}"
                    appendLog("Register failed: ${err.message}", LogLevel.ERROR)
                }
            }
        }
    }

    private fun pollNow() {
        prefs.hubUrl = hubUrlInput.text.toString()
        prefs.deviceToken = deviceTokenInput.text.toString()
        prefs.simSlot = simOptions.getOrNull(simSpinner.selectedItemPosition)?.first ?: -1
        updateHeroStatus()
        appendLog("Polling Hub for queued SMS jobs...", LogLevel.INFO)

        ioExecutor.execute {
            val summary = JobRunner.claimAndSendLoop(applicationContext)
            runOnUiThread {
                val level = if (summary.message.contains("error", ignoreCase = true) ||
                    summary.message.contains("failed", ignoreCase = true)
                ) {
                    LogLevel.ERROR
                } else {
                    LogLevel.SUCCESS
                }
                appendLog("Poll result: processed=${summary.processed}, ${summary.message}", level)
            }
        }
    }

    private fun appendLog(message: String, level: LogLevel) {
        logEntries.add(0, LogEntry(timeFormat.format(Date()), message, level))
        if (logEntries.size > 40) {
            logEntries.removeAt(logEntries.lastIndex)
        }
        logText.text = formatLogs(logEntries)
        logPreviewText.text = formatLogs(logEntries.take(5))
    }

    private fun formatLogs(entries: List<LogEntry>): CharSequence {
        if (entries.isEmpty()) return "Ready."
        val builder = SpannableStringBuilder()
        val timeColor = ContextCompat.getColor(this, R.color.muted)
        entries.forEachIndexed { idx, entry ->
            if (idx > 0) builder.append("\n")
            val timeStart = builder.length
            builder.append("[${entry.time}] ")
            builder.setSpan(
                ForegroundColorSpan(timeColor),
                timeStart,
                builder.length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            val msgStart = builder.length
            builder.append(entry.message)
            val msgColor = when (entry.level) {
                LogLevel.SUCCESS -> ContextCompat.getColor(this, R.color.teal)
                LogLevel.ERROR -> ContextCompat.getColor(this, R.color.red)
                LogLevel.INFO -> ContextCompat.getColor(this, R.color.ink)
            }
            builder.setSpan(
                ForegroundColorSpan(msgColor),
                msgStart,
                builder.length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        return builder
    }
}
