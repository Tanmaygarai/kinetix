package com.kinetix.screenstreamer

import android.net.Uri
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.webrtc.IceCandidate
import java.util.concurrent.TimeUnit
import kotlin.math.min

class SignalingClient(
    private val payload: PairingPayload,
    private val deviceName: String,
    private val screenWidth: Int,
    private val screenHeight: Int,
    private val listener: Listener
) {
    interface Listener {
        fun onSignalingJoined(hostConnected: Boolean)
        fun onHostJoined()
        fun onHostLeft()
        fun onAnswerReceived(sdp: String)
        fun onRemoteIceCandidate(candidate: IceCandidate)
        fun onSessionClosed(reason: String)
        fun onSignalingError(message: String)
    }

    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val handler = Handler(Looper.getMainLooper())
    private var webSocket: WebSocket? = null
    private var closedByUser = false
    private var reconnectAttempt = 0

    private val pingRunnable = object : Runnable {
        override fun run() {
            sendRaw(JSONObject().put("type", "ping"))
            handler.postDelayed(this, 25_000L)
        }
    }

    fun connect() {
        closedByUser = false
        val uri = Uri.parse(payload.wsUrl).buildUpon()
            .appendQueryParameter("sessionId", payload.sessionId)
            .appendQueryParameter("role", "mobile")
            .appendQueryParameter("token", payload.token)
            .build()
            .toString()

        val request = Request.Builder().url(uri).build()
        webSocket = client.newWebSocket(request, socketListener)
    }

    private val socketListener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            reconnectAttempt = 0
            handler.post {
                handler.removeCallbacks(pingRunnable)
                handler.postDelayed(pingRunnable, 25_000L)
            }
            // Share device metadata with dashboard host
            val metaMsg = JSONObject()
                .put("type", "peer-meta")
                .put(
                    "meta",
                    JSONObject()
                        .put("deviceName", deviceName)
                        .put("width", screenWidth)
                        .put("height", screenHeight)
                )
            sendRaw(metaMsg)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            try {
                val json = JSONObject(text)
                when (json.optString("type")) {
                    "session:joined" -> {
                        val hostPresent = json.optBoolean("hostConnected", false)
                        listener.onSignalingJoined(hostPresent)
                    }
                    "host:joined" -> listener.onHostJoined()
                    "host:left" -> listener.onHostLeft()
                    "answer" -> {
                        val sdp = json.optString("sdp", "")
                        if (sdp.isNotEmpty()) listener.onAnswerReceived(sdp)
                    }
                    "ice-candidate" -> {
                        val candObj = json.optJSONObject("candidate") ?: return
                        val candStr = candObj.optString("candidate", "")
                        if (candStr.isEmpty()) return
                        val sdpMid = if (candObj.isNull("sdpMid")) null else candObj.optString("sdpMid")
                        val sdpMLineIndex = if (candObj.isNull("sdpMLineIndex")) 0 else candObj.optInt("sdpMLineIndex")
                        listener.onRemoteIceCandidate(IceCandidate(sdpMid, sdpMLineIndex, candStr))
                    }
                    "session:closed" -> {
                        closedByUser = true
                        listener.onSessionClosed(json.optString("reason", "Session closed"))
                    }
                    "error" -> {
                        listener.onSignalingError(json.optString("message", "Signaling error"))
                    }
                }
            } catch (_: Exception) {
                listener.onSignalingError("Received malformed signaling message")
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, reason)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            handler.removeCallbacks(pingRunnable)
            if (closedByUser) return
            if (code == 4001 || code == 4004 || code == 4009) {
                closedByUser = true
                listener.onSessionClosed(reason.ifEmpty { "Authentication rejected ($code)" })
                return
            }
            scheduleReconnect()
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            handler.removeCallbacks(pingRunnable)
            if (closedByUser) return
            listener.onSignalingError(t.message ?: "Signaling connection interrupted")
            scheduleReconnect()
        }
    }

    private fun scheduleReconnect() {
        reconnectAttempt += 1
        val delayMs = min(15_000L, 1_500L * reconnectAttempt)
        handler.postDelayed({
            if (!closedByUser) connect()
        }, delayMs)
    }

    fun sendOffer(sdp: String) {
        sendRaw(JSONObject().put("type", "offer").put("sdp", sdp))
    }

    fun sendIceCandidate(candidate: IceCandidate) {
        val candObj = JSONObject()
            .put("candidate", candidate.sdp)
            .put("sdpMid", candidate.sdpMid)
            .put("sdpMLineIndex", candidate.sdpMLineIndex)
        sendRaw(JSONObject().put("type", "ice-candidate").put("candidate", candObj))
    }

    private fun sendRaw(obj: JSONObject) {
        try {
            webSocket?.send(obj.toString())
        } catch (_: Exception) {
            // Socket may be closing
        }
    }

    fun disconnect() {
        closedByUser = true
        handler.removeCallbacksAndMessages(null)
        try {
            webSocket?.send(JSONObject().put("type", "disconnect").toString())
            webSocket?.close(1000, "Mobile disconnected")
        } catch (_: Exception) {
            // Ignore
        }
        webSocket = null
        client.dispatcher.executorService.shutdown()
    }
}
