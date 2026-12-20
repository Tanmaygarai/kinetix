package com.kinetix.screenstreamer

import android.Manifest
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.kinetix.screenstreamer.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private var pendingPayload: PairingPayload? = null

    private val statusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != ScreenStreamService.ACTION_STATUS_BROADCAST) return
            val status = intent.getStringExtra(ScreenStreamService.EXTRA_STATUS) ?: "Disconnected"
            val detail = intent.getStringExtra(ScreenStreamService.EXTRA_DETAIL) ?: ""
            val running = intent.getBooleanExtra(ScreenStreamService.EXTRA_RUNNING, false)

            binding.tvStatus.text = status
            binding.tvStatusDetail.text = detail
            binding.btnStartStream.isEnabled = !running
            binding.btnStopStream.isEnabled = running
        }
    }

    private val qrLauncher = registerForActivityResult(ScanContract()) { result ->
        val contents = result.contents ?: return@registerForActivityResult
        val parsed = PairingPayload.fromJson(contents)
        if (parsed == null) {
            Toast.makeText(this, "Invalid Kinetix QR pairing code.", Toast.LENGTH_LONG).show()
            return@registerForActivityResult
        }
        fillPayload(parsed)
        Toast.makeText(this, "Paired with session ${parsed.sessionId}", Toast.LENGTH_SHORT).show()
    }

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        requestScreenCapturePermission()
    }

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        val payload = pendingPayload
        if (result.resultCode == Activity.RESULT_OK && data != null && payload != null) {
            val serviceIntent = Intent(this, ScreenStreamService::class.java).apply {
                action = ScreenStreamService.ACTION_START
                putExtra(ScreenStreamService.EXTRA_PROJECTION_DATA, data)
                putExtra(ScreenStreamService.EXTRA_SESSION_ID, payload.sessionId)
                putExtra(ScreenStreamService.EXTRA_TOKEN, payload.token)
                putExtra(ScreenStreamService.EXTRA_WS_URL, payload.wsUrl)
                putExtra(ScreenStreamService.EXTRA_HTTP_URL, payload.httpUrl)
            }
            ContextCompat.startForegroundService(this, serviceIntent)
            binding.btnStartStream.isEnabled = false
            binding.btnStopStream.isEnabled = true
        } else {
            binding.tvStatus.text = "Permission Cancelled"
            binding.tvStatusDetail.text = "Screen capture permission is required to stream."
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.btnScanQr.setOnClickListener {
            val opts = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt("Scan the QR code in Kinetix Dashboard → Mobile Screen Mode")
                setBeepEnabled(false)
                setOrientationLocked(true)
            }
            qrLauncher.launch(opts)
        }

        binding.btnPastePayload.setOnClickListener {
            val clipboard = getSystemService(ClipboardManager::class.java)
            val text = clipboard?.primaryClip?.getItemAt(0)?.text?.toString() ?: ""
            val parsed = PairingPayload.fromJson(text)
            if (parsed == null) {
                Toast.makeText(this, "Clipboard does not contain a valid Kinetix pairing payload.", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            fillPayload(parsed)
        }

        binding.btnStartStream.setOnClickListener {
            val payload = PairingPayload.fromFields(
                sessionId = binding.etSessionId.text?.toString() ?: "",
                token = binding.etToken.text?.toString() ?: "",
                wsUrl = binding.etWsUrl.text?.toString() ?: ""
            )
            if (payload == null) {
                Toast.makeText(this, "Scan the QR code or enter a valid WebSocket URL, Session ID, and Token.", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            pendingPayload = payload
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                requestScreenCapturePermission()
            }
        }

        binding.btnStopStream.setOnClickListener {
            val stopIntent = Intent(this, ScreenStreamService::class.java).apply {
                action = ScreenStreamService.ACTION_STOP
            }
            startService(stopIntent)
        }
    }

    private fun fillPayload(payload: PairingPayload) {
        binding.etWsUrl.setText(payload.wsUrl)
        binding.etSessionId.setText(payload.sessionId)
        binding.etToken.setText(payload.token)
        binding.tvStatus.text = "Ready to Stream"
        binding.tvStatusDetail.text = "Session ${payload.sessionId} loaded. Tap Start Screen Stream."
    }

    private fun requestScreenCapturePermission() {
        val mpm = getSystemService(MediaProjectionManager::class.java)
        projectionLauncher.launch(mpm.createScreenCaptureIntent())
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(ScreenStreamService.ACTION_STATUS_BROADCAST)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(statusReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            registerReceiver(statusReceiver, filter)
        }
    }

    override fun onStop() {
        unregisterReceiver(statusReceiver)
        super.onStop()
    }
}
