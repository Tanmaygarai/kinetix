package com.kinetix.screenstreamer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import org.webrtc.IceCandidate
import org.webrtc.PeerConnection

class ScreenStreamService : Service() {

    companion object {
        const val ACTION_START = "com.kinetix.screenstreamer.START"
        const val ACTION_STOP = "com.kinetix.screenstreamer.STOP"
        const val ACTION_STATUS_BROADCAST = "com.kinetix.screenstreamer.STATUS"

        const val EXTRA_PROJECTION_DATA = "projection_data"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_WS_URL = "ws_url"
        const val EXTRA_HTTP_URL = "http_url"
        const val EXTRA_STATUS = "status"
        const val EXTRA_DETAIL = "detail"
        const val EXTRA_RUNNING = "running"

        private const val CHANNEL_ID = "kinetix_screen_stream_channel"
        private const val NOTIFICATION_ID = 2048
    }

    private var signalingClient: SignalingClient? = null
    private var webRtcStreamer: WebRtcStreamer? = null
    private var isStreaming = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopStreaming("Stopped by user")
                stopSelf()
            }
            ACTION_START -> {
                if (isStreaming) return START_NOT_STICKY
                val sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: return START_NOT_STICKY
                val token = intent.getStringExtra(EXTRA_TOKEN) ?: return START_NOT_STICKY
                val wsUrl = intent.getStringExtra(EXTRA_WS_URL) ?: return START_NOT_STICKY
                val httpUrl = intent.getStringExtra(EXTRA_HTTP_URL) ?: return START_NOT_STICKY

                @Suppress("DEPRECATION")
                val projectionData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_PROJECTION_DATA, Intent::class.java)
                } else {
                    intent.getParcelableExtra(EXTRA_PROJECTION_DATA)
                }

                if (projectionData == null) {
                    emitStatus("Failed", "Missing MediaProjection permission intent", false)
                    stopSelf()
                    return START_NOT_STICKY
                }

                startForegroundNotification()
                beginStreaming(
                    PairingPayload(sessionId, token, wsUrl, httpUrl),
                    projectionData
                )
            }
        }
        return START_NOT_STICKY
    }

    private fun startForegroundNotification() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_LOW
            )
            manager.createNotificationChannel(channel)
        }

        val stopIntent = Intent(this, ScreenStreamService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            0,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val openIntent = Intent(this, MainActivity::class.java)
        val openPending = PendingIntent.getActivity(
            this,
            1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(getString(R.string.notification_text))
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentIntent(openPending)
            .setOngoing(true)
            .addAction(0, getString(R.string.action_stop), stopPending)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun beginStreaming(payload: PairingPayload, projectionData: Intent) {
        isStreaming = true
        emitStatus("Connecting", "Starting MediaProjection & WebRTC signaling...", true)

        // Cap capture resolution at max 720px short edge for low-latency mobile streaming
        val dm = resources.displayMetrics
        val aspect = dm.heightPixels.toFloat() / dm.widthPixels.coerceAtLeast(1)
        val captureWidth = 720
        val captureHeight = ((captureWidth * aspect).toInt() / 2) * 2

        val streamer = WebRtcStreamer(
            context = this,
            httpBaseUrl = payload.httpUrl,
            onOfferCreated = { sdp ->
                signalingClient?.sendOffer(sdp)
            },
            onIceCandidate = { cand ->
                signalingClient?.sendIceCandidate(cand)
            },
            onConnectionStateChanged = { state ->
                when (state) {
                    PeerConnection.PeerConnectionState.CONNECTING ->
                        emitStatus("Connecting WebRTC", "Negotiating direct peer connection...", true)
                    PeerConnection.PeerConnectionState.CONNECTED ->
                        emitStatus("Connected (Live)", "Streaming full screen to Kinetix dashboard", true)
                    PeerConnection.PeerConnectionState.DISCONNECTED ->
                        emitStatus("Reconnecting", "WebRTC peer connection interrupted", true)
                    PeerConnection.PeerConnectionState.FAILED ->
                        emitStatus("Failed", "WebRTC failed. Configure a TURN server for strict networks.", true)
                    PeerConnection.PeerConnectionState.CLOSED ->
                        emitStatus("Disconnected", "WebRTC peer connection closed", false)
                    else -> {}
                }
            },
            onError = { err ->
                emitStatus("Error", err, false)
                stopStreaming(err)
                stopSelf()
            }
        )
        webRtcStreamer = streamer
        streamer.initialize(projectionData, captureWidth, captureHeight, 24)

        val signaling = SignalingClient(
            payload = payload,
            deviceName = "${Build.MANUFACTURER} ${Build.MODEL}",
            screenWidth = captureWidth,
            screenHeight = captureHeight,
            listener = object : SignalingClient.Listener {
                override fun onSignalingJoined(hostConnected: Boolean) {
                    if (hostConnected) {
                        emitStatus("Negotiating", "Dashboard connected. Sending WebRTC offer...", true)
                        webRtcStreamer?.createAndSendOffer()
                    } else {
                        emitStatus("Waiting for Dashboard", "Connected to session ${payload.sessionId}", true)
                    }
                }

                override fun onHostJoined() {
                    emitStatus("Negotiating", "Dashboard rejoined. Sending WebRTC offer...", true)
                    webRtcStreamer?.resetPeer()
                    webRtcStreamer?.createAndSendOffer()
                }

                override fun onHostLeft() {
                    emitStatus("Waiting for Dashboard", "Dashboard left the session", true)
                    webRtcStreamer?.resetPeer()
                }

                override fun onAnswerReceived(sdp: String) {
                    webRtcStreamer?.handleRemoteAnswer(sdp)
                }

                override fun onRemoteIceCandidate(candidate: IceCandidate) {
                    webRtcStreamer?.addRemoteIceCandidate(candidate)
                }

                override fun onSessionClosed(reason: String) {
                    stopStreaming(reason)
                    stopSelf()
                }

                override fun onSignalingError(message: String) {
                    emitStatus("Signaling Error", message, isStreaming)
                }
            }
        )
        signalingClient = signaling
        signaling.connect()
    }

    private fun stopStreaming(reason: String) {
        if (!isStreaming && signalingClient == null && webRtcStreamer == null) return
        isStreaming = false
        signalingClient?.disconnect()
        signalingClient = null
        webRtcStreamer?.release()
        webRtcStreamer = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        emitStatus("Disconnected", reason, false)
    }

    private fun emitStatus(status: String, detail: String, running: Boolean) {
        val intent = Intent(ACTION_STATUS_BROADCAST).apply {
            setPackage(packageName)
            putExtra(EXTRA_STATUS, status)
            putExtra(EXTRA_DETAIL, detail)
            putExtra(EXTRA_RUNNING, running)
        }
        sendBroadcast(intent)
    }

    override fun onDestroy() {
        stopStreaming("Service destroyed")
        super.onDestroy()
    }
}
