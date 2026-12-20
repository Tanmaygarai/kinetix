package com.kinetix.screenstreamer

import org.json.JSONObject

data class PairingPayload(
    val sessionId: String,
    val token: String,
    val wsUrl: String,
    val httpUrl: String
) {
    companion object {
        private val SESSION_REGEX = Regex("^KX-[A-Z0-9]{4}-[A-Z0-9]{4}$")

        fun fromJson(raw: String): PairingPayload? {
            return try {
                val obj = JSONObject(raw.trim())
                val sessionId = obj.optString("sessionId", "").trim().uppercase()
                val token = obj.optString("token", "").trim()
                val wsUrl = obj.optString("wsUrl", "").trim()
                val httpUrl = obj.optString("httpUrl", "").trim()

                if (!SESSION_REGEX.matches(sessionId)) return null
                if (token.length < 16) return null
                if (!wsUrl.startsWith("ws://") && !wsUrl.startsWith("wss://")) return null

                val derivedHttp = if (httpUrl.startsWith("http://") || httpUrl.startsWith("https://")) {
                    httpUrl.trimEnd('/')
                } else {
                    wsUrl
                        .replaceFirst("wss://", "https://")
                        .replaceFirst("ws://", "http://")
                        .substringBefore("/ws/signaling")
                        .trimEnd('/')
                }

                PairingPayload(
                    sessionId = sessionId,
                    token = token,
                    wsUrl = wsUrl,
                    httpUrl = derivedHttp
                )
            } catch (_: Exception) {
                null
            }
        }

        fun fromFields(sessionId: String, token: String, wsUrl: String): PairingPayload? {
            val cleanId = sessionId.trim().uppercase()
            val cleanToken = token.trim()
            val cleanWs = wsUrl.trim()
            if (!SESSION_REGEX.matches(cleanId)) return null
            if (cleanToken.length < 16) return null
            if (!cleanWs.startsWith("ws://") && !cleanWs.startsWith("wss://")) return null

            val derivedHttp = cleanWs
                .replaceFirst("wss://", "https://")
                .replaceFirst("ws://", "http://")
                .substringBefore("/ws/signaling")
                .trimEnd('/')

            return PairingPayload(
                sessionId = cleanId,
                token = cleanToken,
                wsUrl = cleanWs,
                httpUrl = derivedHttp
            )
        }
    }
}
