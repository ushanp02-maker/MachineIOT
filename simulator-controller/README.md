# MachineIOT Simulator Controller

A standalone native Android remote for the Arduino Uno simulator. It uses Classic Bluetooth RFCOMM/SPP with a paired HC-05 or HC-06. The app has no cloud or network service dependency and requests no internet permission.

## Build and install

1. Open this `simulator-controller` directory in Android Studio. Use the Gradle wrapper, JDK 17, Android SDK Platform 35, and Build-Tools 35.0.0. The phone needs Android 6.0 (API 23) or newer and Bluetooth Classic.
2. In Android Studio, choose **Build → Build Bundle(s) / APK(s) → Build APK(s)**, or run the wrapper from this directory.

   ```powershell
   .\gradlew.bat :app:assembleDebug
   ```

   On Linux/macOS run `./gradlew :app:assembleDebug`. Output is `app/build/outputs/apk/debug/app-debug.apk`.
3. Install using Android Studio's **Run** button, or turn on USB debugging, connect the phone, authorize the computer, and install with `adb install -r app/build/outputs/apk/debug/app-debug.apk`. Alternatively, open the APK on your phone and allow installation from that source when Android prompts.

## Operate

1. Pair the HC-05/HC-06 in Android Bluetooth settings using the module's configured pairing PIN. Turn on Bluetooth and grant the app **Nearby devices** permission on Android 12 and newer.
2. Select the paired module and tap **Connect**. The app requests STOP, then verifies the disarmed zero-output state. Tap **Enable outputs** when ready. Reconnects start with the same stop and confirmation.
3. Move the sliders. The text beneath each label shows the Arduino's confirmed setting. Use **Peltier off** to clear a heating timeout, then wait for cooldown before trying again.
4. **EMERGENCY STOP** zeroes the sliders and requests an immediate stop. Read the acknowledgement. If communication is lost, the app reports that and the Arduino watchdog shuts down the outputs. Leaving the app, putting it in the background, or disconnecting attempts STOP before closing the Bluetooth link.

The **Peltier Heating Power** slider requests PWM duty in percent. See the [hardware and safety guide](../docs/machine-simulator-hardware.md) before applying actuator power.

## Protocol tests without Android hardware

```sh
mkdir -p /tmp/machineiot-protocol-tests
javac -d /tmp/machineiot-protocol-tests app/src/main/java/com/machineiot/simulator/Protocol.java tests/ProtocolTest.java
java -ea -cp /tmp/machineiot-protocol-tests com.machineiot.simulator.ProtocolTest
```
