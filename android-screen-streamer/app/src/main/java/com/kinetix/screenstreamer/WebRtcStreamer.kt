package com.kinetix.screenstreamer

import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class WebRtcStreamer(
    private val context: Context,
    private val httpBaseUrl: String,
    private val onOfferCreated: (String) -> Unit,
    private val onIceCandidate: (IceCandidate) -> Unit,
    private val onConnectionStateChanged: (PeerConnection.PeerConnectionState) -> Unit,
    private val onError: (String) -> Unit
) {
    private val eglBase: EglBase = EglBase.create()
    private val executor = Executors.newSingleThreadExecutor()
    private var factory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var videoCapturer: VideoCapturer? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private val pendingRemoteCandidates = mutableListOf<IceCandidate>()
    private var remoteDescriptionSet = false
    private var disposed = false

    fun initialize(projectionData: Intent, width: Int, height: Int, fps: Int) {
        executor.execute {
            try {
                val initOptions = PeerConnectionFactory.InitializationOptions.builder(context)
                    .setEnableInternalTracer(false)
                    .createInitializationOptions()
                PeerConnectionFactory.initialize(initOptions)

                val encoderFactory = DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true)
                val decoderFactory = DefaultVideoDecoderFactory(eglBase.eglBaseContext)
                factory = PeerConnectionFactory.builder()
                    .setVideoEncoderFactory(encoderFactory)
                    .setVideoDecoderFactory(decoderFactory)
                    .createPeerConnectionFactory()

                val pcf = factory ?: return@execute
                surfaceTextureHelper = SurfaceTextureHelper.create("ScreenCaptureThread", eglBase.eglBaseContext)

                val capturer = ScreenCapturerAndroid(
                    projectionData,
                    object : MediaProjection.Callback() {
                        override fun onStop() {
                            onError("Screen capture stopped by system")
                        }
                    }
                )
                videoCapturer = capturer

                videoSource = pcf.createVideoSource(capturer.isScreencast)
                capturer.initialize(surfaceTextureHelper, context, videoSource!!.capturerObserver)
                capturer.startCapture(width, height, fps)

                videoTrack = pcf.createVideoTrack("kinetix-screen-0", videoSource)
                videoTrack?.setEnabled(true)

                buildPeerConnection()
            } catch (e: Exception) {
                onError("Failed to initialize screen capture: ${e.message}")
            }
        }
    }

    private fun fetchIceServers(): List<PeerConnection.IceServer> {
        val defaults = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )
        return try {
            val client = OkHttpClient.Builder()
                .connectTimeout(6, TimeUnit.SECONDS)
                .readTimeout(6, TimeUnit.SECONDS)
                .build()
            val req = Request.Builder().url("$httpBaseUrl/api/webrtc/config").build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return defaults
                val body = res.body?.string() ?: return defaults
                val root = JSONObject(body)
                val arr = root.optJSONArray("iceServers") ?: return defaults
                val list = mutableListOf<PeerConnection.IceServer>()
                for (i in 0 until arr.length()) {
                    val item = arr.getJSONObject(i)
                    val urlsRaw = item.opt("urls")
                    val urls = mutableListOf<String>()
                    when (urlsRaw) {
                        is String -> urls.add(urlsRaw)
                        is org.json.JSONArray -> {
                            for (j in 0 until urlsRaw.length()) {
                                urls.add(urlsRaw.getString(j))
                            }
                        }
                    }
                    if (urls.isEmpty()) continue
                    val builder = PeerConnection.IceServer.builder(urls)
                    val username = item.optString("username", "")
                    val credential = item.optString("credential", "")
                    if (username.isNotEmpty() && credential.isNotEmpty()) {
                        builder.setUsername(username).setPassword(credential)
                    }
                    list.add(builder.createIceServer())
                }
                if (list.isEmpty()) defaults else list
            }
        } catch (_: Exception) {
            defaults
        }
    }

    private fun buildPeerConnection() {
        val pcf = factory ?: return
        peerConnection?.close()
        remoteDescriptionSet = false
        pendingRemoteCandidates.clear()

        val iceServers = fetchIceServers()
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        }

        val pc = pcf.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidate(candidate: IceCandidate?) {
                if (candidate != null) onIceCandidate(candidate)
            }
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: org.webrtc.DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
            override fun onConnectionChange(newState: PeerConnection.PeerConnectionState?) {
                if (newState != null) {
                    onConnectionStateChanged(newState)
                }
            }
        }) ?: run {
            onError("Could not create PeerConnection")
            return
        }

        videoTrack?.let { track ->
            pc.addTrack(track, listOf("kinetix-screen-stream"))
        }

        peerConnection = pc
    }

    fun createAndSendOffer() {
        executor.execute {
            if (disposed) return@execute
            if (peerConnection == null) buildPeerConnection()
            val pc = peerConnection ?: return@execute

            val constraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "false"))
                mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "false"))
            }

            pc.createOffer(object : SimpleSdpObserver() {
                override fun onCreateSuccess(desc: SessionDescription?) {
                    if (desc == null) return
                    pc.setLocalDescription(object : SimpleSdpObserver() {
                        override fun onSetSuccess() {
                            onOfferCreated(desc.description)
                        }

                        override fun onSetFailure(error: String?) {
                            onError("Failed to set local SDP: $error")
                        }
                    }, desc)
                }

                override fun onCreateFailure(error: String?) {
                    onError("Failed to create WebRTC offer: $error")
                }
            }, constraints)
        }
    }

    fun handleRemoteAnswer(sdp: String) {
        executor.execute {
            val pc = peerConnection ?: return@execute
            val answer = SessionDescription(SessionDescription.Type.ANSWER, sdp)
            pc.setRemoteDescription(object : SimpleSdpObserver() {
                override fun onSetSuccess() {
                    remoteDescriptionSet = true
                    for (cand in pendingRemoteCandidates) {
                        pc.addIceCandidate(cand)
                    }
                    pendingRemoteCandidates.clear()
                }

                override fun onSetFailure(error: String?) {
                    onError("Failed to set remote answer: $error")
                }
            }, answer)
        }
    }

    fun addRemoteIceCandidate(candidate: IceCandidate) {
        executor.execute {
            val pc = peerConnection
            if (pc != null && remoteDescriptionSet) {
                pc.addIceCandidate(candidate)
            } else {
                pendingRemoteCandidates.add(candidate)
            }
        }
    }

    fun resetPeer() {
        executor.execute {
            if (!disposed) {
                buildPeerConnection()
            }
        }
    }

    fun release() {
        disposed = true
        executor.execute {
            try {
                videoCapturer?.stopCapture()
            } catch (_: Exception) {
            }
            videoCapturer?.dispose()
            videoCapturer = null

            videoTrack?.dispose()
            videoTrack = null

            videoSource?.dispose()
            videoSource = null

            surfaceTextureHelper?.dispose()
            surfaceTextureHelper = null

            peerConnection?.close()
            peerConnection?.dispose()
            peerConnection = null

            factory?.dispose()
            factory = null

            eglBase.release()
        }
        executor.shutdown()
    }

    private open class SimpleSdpObserver : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription?) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) {}
        override fun onSetFailure(error: String?) {}
    }
}
