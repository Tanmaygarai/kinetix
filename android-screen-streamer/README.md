# Kinetix Android Screen Streamer

Companion native Kotlin Android app for **Mobile Screen Mode** inside the Kinetix Virtual Mouse Controller dashboard. It captures the phone's full screen using Android's `MediaProjection` API inside a `mediaProjection` Foreground Service and streams it over **real WebRTC** through the Kinetix WebSocket signaling server.

## Requirements

- Android Studio Hedgehog / Iguana / Jellyfish or newer
- JDK 17
- Android SDK 34 (`minSdk 26`, Android 8.0+)
- A running Kinetix web server accessible over HTTPS/WSS (recommended for real devices) or HTTP/WS on the same LAN

## Build APK Automatically with GitHub Actions (No Android Studio Needed)

1. Push/sync this repository to GitHub (use the **GitHub** button in AI Studio).
2. Open your repository on GitHub and click the **Actions** tab.
3. Select **Build Android APK** on the left, then click **Run workflow** (it also runs automatically whenever files in `android-screen-streamer/` are pushed to `main`/`master`).
4. When the job finishes with a green checkmark, open the run and download **`KinetixScreenStreamer-debug-apk`** from **Artifacts**.
5. Unzip it to get `app-debug.apk` and install it on your Android phone (allow **Install unknown apps** if prompted).

## Build APK in Android Studio

1. Open Android Studio and select **Open**, then choose the `android-screen-streamer/` folder inside this project workspace.
2. Wait for Gradle sync to finish (downloads `io.getstream:stream-webrtc-android`, `okhttp`, and `zxing-android-embedded`).
3. To build a debug APK:
   - Go to **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
   - The generated APK will be located at:
     `android-screen-streamer/app/build/outputs/apk/debug/app-debug.apk`
4. Or run via terminal inside `android-screen-streamer/` (after generating/opening Gradle wrapper in Android Studio):
   ```bash
   ./gradlew assembleDebug
   ```
5. Transfer and install `app-debug.apk` on your Android phone (enable **Install unknown apps** if prompted), or click **Run** directly in Android Studio with USB debugging enabled.

## How to Pair and Stream

1. Open the Kinetix website on your PC/laptop and navigate to **Dashboard**.
2. Switch the input toggle to **Mobile Screen Mode**.
3. Click **Connect Mobile** to create a real authenticated session and display the QR code.
4. Open **Kinetix Screen Streamer** on your Android device.
5. Tap **Scan QR Code** and point at the dashboard QR code (or copy the **Manual Pairing Payload** JSON and tap **Paste Pairing JSON from Clipboard**).
6. Tap **Start Screen Stream** and grant Android's system screen-capture permission.
7. A persistent notification appears while streaming; the live phone screen appears in your Kinetix dashboard once the real WebRTC connection reaches **Connected**.
8. Tap **Stop** in the app or notification (or **Disconnect** on the dashboard) to end the session cleanly.

## TURN Server Note (Mobile Data / Strict NATs)

By default, the signaling server supplies public Google STUN servers (`stun.l.google.com:19302`). If your phone and computer are on different networks or behind symmetric NAT/firewalls, set these environment variables on your Kinetix server (`.env`):

```env
TURN_URL=turn:your-turn-server.example.com:3478
TURN_USERNAME=your-username
TURN_CREDENTIAL=your-password
```

The Android app automatically fetches `/api/webrtc/config` before negotiating WebRTC, so no app rebuild is needed when adding TURN credentials.
