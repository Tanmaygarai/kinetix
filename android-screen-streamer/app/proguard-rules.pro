# Keep WebRTC native/JNI classes intact if minification is enabled in release builds
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**
