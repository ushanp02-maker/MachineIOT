# Commission an ESP32 monitoring device

## Wire the sensors

Disconnect power before wiring. Connect sensor grounds to the ESP32 ground.

| Sensor | Connections | Initial commissioning |
| --- | --- | --- |
| MPU6050 GY-521 | 3.3 V, GND, SDA GPIO 21, SCL GPIO 22 | Enabled by default. |
| DS18B20 | VDD 3.3 V, GND, DATA GPIO 4, external 4.7 kΩ pull-up from DATA to 3.3 V | Leave disabled until the pull-up is fitted. |
| INMP441 | VDD 3.3 V, GND, SCK GPIO 26, WS GPIO 25, SD GPIO 33, L/R GND | Leave disabled until connected. |

Power the DevKit through a suitable regulated supply. The firmware omits battery level because it does not measure battery voltage. Mount the vibration board firmly to the machine and put the temperature probe in reliable contact with the surface being monitored.

## Prepare MachineIOT on Windows

1. Start the application using the [Windows setup](../README.md#run-machineiot-on-windows). Sign in as a company administrator, create the physical machine, and open **IoT devices**.
2. Enter a device name and select **Physical device** if a source selector is shown. Click **Create pairing code**. Under **Manage**, select the machine and click **Save assignment**.
3. Copy the application-generated **Device ID** (a UUID) and the **one-time pairing code**. Pair within 15 minutes or use **Issue pairing code** to get a fresh code. Keep the code private. The ESP32 reports its own hardware identifier automatically.
4. Run `ipconfig` in PowerShell. Find **IPv4 Address** for the active Wi-Fi or Ethernet adapter on the same network as the ESP32. Use that address, for example `http://192.168.1.50:8086`. The ESP32 needs a 2.4 GHz network with client-to-client access and access to NTP. Avoid guest networks with client isolation.
5. Confirm Spring Boot listens on TCP 8086. From the laptop, use `Invoke-RestMethod http://localhost:8086/api/health`. If the ESP32 cannot connect, verify the network profile is **Private** and run this in an administrator PowerShell, replacing the example address with the laptop's LAN IPv4 address.

```powershell
New-NetFirewallRule -DisplayName "MachineIOT ESP32 development" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8086 -LocalAddress 192.168.1.50 -RemoteAddress LocalSubnet -Profile Private
```

Remove the rule when finished with `Remove-NetFirewallRule -DisplayName "MachineIOT ESP32 development"`. Only port 8086 needs LAN access. Keep MySQL and Firebase emulators on loopback and leave their administration interfaces off the LAN.

Local HTTP accepts a private IPv4 address and sends the pairing code, device credential, and readings in cleartext. Use it only on an isolated or trusted development LAN. Leave `ENABLE_LOCAL_HTTP` at `0` for production, use an `https://` origin with a matching hostname, and set `ROOT_CA` to the issuing trust anchor in PEM format. The sketch verifies the certificate and hostname. Use a fresh pairing code when moving an already paired device to a different origin.

## Configure and upload with Arduino IDE

1. In Arduino IDE 2, open **File → Preferences** and add `https://espressif.github.io/arduino-esp32/package_esp32_index.json` to **Additional Boards Manager URLs**.
2. In **Boards Manager**, install **esp32 by Espressif Systems 2.0.17**. Select **DOIT ESP32 DEVKIT V1** (FQBN `esp32:esp32:esp32doit-devkit-v1`). In **Library Manager**, install **ArduinoJson 7.3.1** by Benoit Blanchon, **OneWire 2.3.8** by Paul Stoffregen, and **DallasTemperature 4.0.6** by Miles Burton. WiFi, HTTPClient, WiFiClientSecure, Preferences, Wire, I2S, and ESP system headers come from the board package.
3. In PowerShell at the repository root, copy the template. If you already created a local configuration, preserve it and add the new flags from the template instead.

```powershell
Copy-Item .\firmware\monitoring-device\local_config.example.h .\firmware\monitoring-device\local_config.h
```

4. Edit the ignored `local_config.h`. Set `WIFI_SSID`, `WIFI_PASSWORD`, `DEVICE_ID`, and `PAIRING_CODE`. Keep the default `TELEMETRY_INTERVAL_MS` of `5000`. For this Windows LAN setup, set `API_ORIGIN` to the laptop address from above and `ENABLE_LOCAL_HTTP` to `1`. Leave `ENABLE_TEMPERATURE_SENSOR` and `ENABLE_MICROPHONE` set to `0` for vibration-only commissioning. Keep any real credentials out of Git.
5. Open `firmware/monitoring-device/monitoring-device.ino` in Arduino IDE. Connect the ESP32 via a data-capable USB cable, select its COM port, click **Verify**, then **Upload**. If upload stalls at **Connecting…**, hold **BOOT** until writing starts.
6. Open **Serial Monitor** at **115200 baud** and reset the board. Check for the hardware identifier, assigned Wi-Fi IP, sensor detection, synchronized time, pairing success, then `Telemetry response: 200`. The pairing response is stored in NVS and survives reset. Clear the one-time code from the local header after pairing. A rejected credential requires a fresh code and firmware upload. Serial output omits passwords, pairing codes, and bearer credentials.

The hardware identifier is `ESP32-` plus the 12 uppercase hexadecimal digits of the Wi-Fi station MAC returned by `esp_read_mac`. For example, `02:11:22:33:44:55` becomes `ESP32-021122334455`. Older firmware and registered IDs remain compatible. The hardware identifier labels the board. The application UUID and issued credential are used for telemetry.

## Verify measurements and calibrate

1. Open the assigned machine. Confirm the device comes online and current vibration values and timestamps advance. With only the MPU6050 enabled, temperature and acoustic readings should display **Unavailable**. The machine should show **Insufficient data** for condition analysis. A reading is physical when its archived `synthetic` field is `false`.
2. Compare stationary and moving readings. The sketch reports mean-removed X/Y/Z, vector vibration RMS, peak, and crest factor in the API's units. Dominant frequency is estimated from a 128-sample window at a nominal 250 Hz. Failed or clipped MPU6050 windows are omitted. Compare results against a known vibration reference before relying on thresholds.
3. After fitting the DS18B20 pull-up, set `ENABLE_TEMPERATURE_SENSOR` to `1`, upload, and confirm valid surface temperature and a plausible rate of change. Unplugging the probe should make temperature unavailable. Enable and verify the microphone separately after wiring it.
4. Open **Calibration**, select the machine, enter a mode for the normal load, and click **Start collecting**. Collect at least 12 healthy samples of **both** temperature and vibration, about one minute at the default interval. Keep the load stable and the sensors mounted as they will be in operation. Click **Calculate baseline**, review the measurements, then **Approve baseline**. The microphone is optional unless included in the approved baseline. A demo baseline cannot serve a physical device. Repeat calibration after changing devices, mounting, or operating load.

A failed telemetry request is retried with its original event ID, up to three retries within 30 seconds. After that the device captures a fresh reading. Partial readings remain available in charts, and missing required signals suppress both health scores and fault time estimates. Actual Wi-Fi connectivity, mounting, sensor readings, and battery operation still require bench verification.
