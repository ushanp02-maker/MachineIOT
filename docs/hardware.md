# Commission a MachineIOT monitor

## Wire the ESP32 DevKit V1

Disconnect power before wiring. Connect all sensor grounds to ESP32 ground.

| Component | Connections | First setup |
| --- | --- | --- |
| Setup button | Momentary normally-open button between GPIO 13 and GND. The firmware enables the internal pull-up. | Leave released at power-on. |
| MPU6050 / MPU6500 | 3.3 V, GND, SDA GPIO 21, SCL GPIO 22, AD0 to GND for 0x68 | Enabled by default. |
| DS18B20 | 3.3 V, GND, DATA GPIO 4, external 4.7 kΩ pull-up from DATA to 3.3 V | Leave disabled until the pull-up is fitted. |
| INMP441 | 3.3 V, GND, SCK GPIO 26, WS GPIO 25, SD GPIO 33, L/R GND | Leave disabled until connected. |

Use a suitable regulated supply. Battery level is unavailable because this firmware does not measure battery voltage. Mount the MPU6050 firmly and place the temperature probe in reliable contact with the machine surface.

The firmware probes I²C addresses `0x68` and `0x69` at 100 kHz. Serial Monitor reports the detected address and chip ID. WHO_AM_I `0x68` selects MPU6050 and `0x70` selects MPU6500. Both use ±2 g at 16,384 counts/g, a 250 Hz output rate, and approximately 94 Hz (6050) or 92 Hz (6500) accelerometer filtering. An unsupported identity or failed sample stays unavailable. Upload without enabling an erase-all-flash option so the board retains its NVS settings.

## Build and upload once

1. In Arduino IDE 2, add `https://espressif.github.io/arduino-esp32/package_esp32_index.json` under **File → Preferences → Additional Boards Manager URLs**.
2. In **Boards Manager** install **esp32 by Espressif Systems 2.0.17**. Select **DOIT ESP32 DEVKIT V1** (FQBN `esp32:esp32:esp32doit-devkit-v1`). In **Library Manager** install **ArduinoJson 7.3.1**, **OneWire 2.3.8**, and **DallasTemperature 4.0.6**. Networking, DNS, Preferences, Wire and I2S are included in the ESP32 board package.
3. Open `firmware/monitoring-device/monitoring-device.ino`. Arduino IDE loads the companion files in the same folder. Connect the ESP32 using a data-capable USB cable, select its COM port, then click **Verify** and **Upload**. If upload stalls at **Connecting…**, hold **BOOT** until writing starts.
4. Use the same build for other ESP32 DevKit V1 monitors. The firmware reads the station MAC with `esp_read_mac()` and formats it as `ESP32-XXXXXXXXXXXX`. The hardware identifier identifies the board. MachineIOT separately issues a device UUID and a revocable credential.

If upgrading from firmware that used `local_config.h`, preserve any private copy securely and stop using it for builds. The new firmware cannot read settings embedded in the previous binary. Open USB setup with the existing device UUID and issue a fresh pairing code. The old credential keys are removed after saving the new configuration.

## Prepare MachineIOT and the network

1. Start MachineIOT using the [Windows setup](../README.md#run-machineiot-on-windows). Sign in as a company administrator, create the machine, and open **IoT devices**. Register a **Physical device**, click **Manage**, and assign it to the machine.
2. Copy the application-generated device UUID and the one-time code. Codes expire in 15 minutes. Use **Issue pairing code** if one expires or was already consumed. Leave the registered hardware identifier empty on initial claim. The ESP32 submits its own identifier and the Devices page displays it after pairing.
3. For development, run `ipconfig` on the laptop and find the IPv4 address of the network shared with the ESP32. A sample origin is `http://192.168.1.50:8086`. Test Spring Boot locally with `Invoke-RestMethod http://localhost:8086/api/health`. On another LAN host, use the laptop's IP in the same request to confirm reachability.
4. If needed, open **only** port 8086 on the Windows **Private** profile. Run the following in an administrator PowerShell and substitute the laptop's LAN address.

```powershell
New-NetFirewallRule -DisplayName "MachineIOT ESP32 development" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8086 -LocalAddress 192.168.1.50 -RemoteAddress LocalSubnet -Profile Private
```

Remove the rule afterward with `Remove-NetFirewallRule -DisplayName "MachineIOT ESP32 development"`. Keep MySQL, Firebase emulators and administration endpoints on loopback. The frontend and AI service need no inbound access from the ESP32.

The ESP32 needs **2.4 GHz** Wi-Fi. On a phone hotspot, select 2.4 GHz or the phone's compatibility mode and connect both the laptop and the ESP32 to it. Some hotspots isolate connected clients. If the ESP32 connects but cannot reach the laptop's port 8086, check client isolation, the Windows network profile, and the assigned IPv4 address. Use a router or hotspot that allows client-to-client traffic if necessary. Use an NTP-accessible network and keep the laptop clock synchronized.

## Configure through USB (recommended)

1. Pull the update on the working branch.

   ```powershell
   git switch feature/machineiot-platform
   git pull --ff-only origin feature/machineiot-platform
   ```

2. [Build and upload once](#build-and-upload-once). In Arduino IDE select **DOIT ESP32 DEVKIT V1** and the ESP32's COM port. If unsure which port belongs to the ESP32, unplug and reconnect it and see which port appears under **Tools → Port** or in Windows Device Manager. Close Arduino Serial Monitor and any other app using that port before opening Web Serial.
3. On the Samsung Galaxy A16, set Mobile Hotspot to **2.4 GHz** and connect the laptop. Keep it on that network throughout setup. Run `ipconfig` in PowerShell and find the IPv4 address for the adapter on that hotspot. Use `http://<IPv4-address>:8086` for a trusted development network. For example, `http://192.168.40.19:8086` is valid only if that address belongs to the laptop. Check [Windows firewall and hotspot isolation](#prepare-machineiot-and-the-network) if the ESP32 can join Wi-Fi but cannot reach Spring Boot.
4. Start the [Windows development stack](../README.md#run-machineiot-on-windows). Open the dashboard on the laptop in desktop Chrome or Edge at `http://localhost:5173` or an HTTPS origin. Sign in as a company administrator. In **IoT devices**, register a **Physical device**, open **Manage**, and assign it to a machine. Reuse the same record during future configuration. **Issue fresh pairing code** makes a new code for the existing record.
5. Click **Configure ESP32 via USB → Connect serial device**. Select the ESP32 COM port and grant browser access. The dashboard briefly retries identification while the ESP32 reboots. Confirm the hardware ID and firmware version shown.
6. Enter the Galaxy hotspot SSID and password, or select the SSID from **Scan Wi-Fi**. Confirm the laptop backend origin. Tick **Allow development HTTP on a trusted LAN** for the private development URL. For HTTPS, enter the hostname and the root CA in PEM format. Set the sensor options and telemetry interval. The registered UUID and current pairing code are filled in when available.
7. Click **Test Wi-Fi** and wait for the ESP32 to connect. Click **Test backend** to check that the ESP32 can reach Spring Boot. Recheck the current laptop IPv4 address, Windows firewall, and the hotspot's client-isolation setting if the second test fails. A USB connection only proves the browser can reach the board.
8. Click **Pair device**, then **Save configuration and restart**. On a previously configured board, check the confirmation before rotating credentials or replacing the configuration. After startup, the board reports telemetry over its Wi-Fi connection. Keep USB connected for power. Open the assigned machine and verify that the timestamp and real vibration or temperature readings advance. Keep unavailable sensors disabled until connected.

For a Wi-Fi-only change, reopen USB setup on the same device record and use **Test Wi-Fi**, **Test backend**, and **Save configuration and restart** with the existing credential. On an unchanged SSID, an empty password field retains the saved password. For a backend origin or trust change, issue a fresh code for the same UUID and re-pair. Changing the assigned machine uses the dashboard assignment alone. The USB flow works with the hotspot off or expired.

USB sessions expire after 45 seconds without a request or ten minutes total. A clean disconnect restores saved settings. If the cable is pulled during a session and opening the port does not reset the board, wait for timeout or reset the board and reconnect. Successful pairing rotates the server credential immediately. If the session ends after pairing and before saving, issue a fresh code for the same device. Failed connectivity tests leave the NVS configuration untouched. A charge-only cable, busy COM port, insecure dashboard origin, or unsupported browser can prevent USB setup. Use the fallback below if needed.

The serial protocol uses 115200 baud and newline-delimited `MIOT `-prefixed JSON. Requests include a numeric ID and a command. `hello` reports the protocol version and hardware identity, and `begin` issues a session token for subsequent requests. `wifi`, `backend`, `pair`, and `save` take draft settings. `scan`, `networks`, `status`, `restart`, and `end` manage setup and expose sanitized status. The dashboard ignores ordinary serial diagnostics and never stores Wi-Fi passwords or pairing codes in browser storage.

## Use the fallback Wi-Fi setup portal

1. Open a USB serial terminal at **115200 baud** and power the board. A new board starts a WPA-protected hotspot with SSID `MachineIOT-` followed by its station MAC digits. The serial terminal prints the SSID and a random, single-session hotspot password. The owner should read it from a private USB session or receive it privately from the commissioning operator. A generic USB serial terminal works for later setup so Arduino IDE is optional after flashing.
2. On a phone or laptop, connect to that hotspot. If asked, choose to remain connected without internet. Open the captive page when shown or manually browse to **http://192.168.4.1**. If necessary, disable mobile-data fallback temporarily. The portal runs for ten minutes and uses assets stored on the ESP32.
3. Use **Scan networks** and select an SSID, or type it manually for a hidden network. Enter the Wi-Fi password or explicitly select an open network. Press **Test Wi-Fi** and wait for **Connected**. During scanning or a change of radio channel, reconnect to the setup hotspot if the phone drops it.
4. Enter the backend origin, UUID and desired sensor flags. For a private development IP, enable **Allow development HTTP**. For production, enter the HTTPS origin and its trusted root CA as PEM. Press **Test backend**. HTTPS may need a moment for NTP before it can validate certificates.
5. Enter the one-time code and press **Pair device**, then **Save and restart**. Pairing returns a credential to ESP32 memory. Saving writes the complete configuration to NVS. The one-time code is never stored. Pairing rotates the server credential immediately, so finish saving before closing the portal. If pairing succeeded but power was lost before save, issue a fresh code.
6. After restart, the hotspot shuts down and the ESP32 begins publishing every five seconds by default. Keep temperature and microphone disabled until their hardware is ready. Verify **IoT devices → Manage** shows the hardware identifier, and the assigned machine shows fresh vibration readings and timestamps. Missing sensors display **Unavailable**. Calibrate from representative real measurements after both temperature and vibration are working. Synthetic baselines remain separate.

## Change settings, re-pair or reset

- **Reopen setup:** hold the GPIO 13 button for at least five seconds but less than fifteen, then release. Serial prints a fresh hotspot password. Short presses do not affect settings. Changing Wi-Fi, interval, or sensor flags retains the credential when the backend identity stays the same. Leave the password blank for the same saved SSID to reuse it. Test, save and restart.
- **Change backend or recover from rejection:** use a fresh one-time code for the configured backend and UUID. A change to the origin, trust anchor or transport configuration requires pairing. Revoking a device or administratively disabling it rejects old credentials. Transient failures retry without starting a hotspot. Same-company machine reassignment stays entirely in MachineIOT.
- **Transfer hardware across companies:** both companies must authorize the transfer. The source administrator disables the existing physical device. The destination administrator registers a new physical device and supplies its UUID to a platform administrator. In **Platform devices → Transfer physical hardware**, the platform administrator enters both UUIDs. The transaction ends the source assignment, preserves both tenants' historical data, reserves the hardware for the destination UUID, and invalidates old credentials and preissued codes. The destination administrator issues a fresh code, assigns its machine, and pairs the board using the setup portal.
- **Clear local pairing:** use **Clear local pairing credential** in the portal. The server credential stays valid until revoked in MachineIOT. This is useful for recovery if local pairing must be deliberately removed.
- **Factory reset:** hold GPIO 13 for at least fifteen seconds and release to arm confirmation. Within sixty seconds, hold it for at least five seconds and release again. The portal's **Restore factory settings** button also arms the same physical confirmation. Serial reports the steps. Reset erases the board's configuration and restarts it in first-boot setup. Revoke the old credential in MachineIOT if retiring or handing over the board.

## Security and bench verification

The setup portal uses plain HTTP inside the protected access point. Keep its temporary password private. The portal is bound to the AP address, uses a per-session request token, and does not return saved passwords, codes or device credentials. Serial shows only the temporary hotspot password and diagnostics. Development HTTP exposes pairing and telemetry credentials to the network, so use it only on a trusted private LAN. Production requests validate the server certificate and hostname and do not follow redirects. Standard NVS keeps settings through power loss, but physical flash access can expose saved credentials on boards without flash encryption. Enable encrypted flash and NVS in a production manufacturing process and revoke credentials when a device is lost.

| Bench check | Expected result |
| --- | --- |
| USB commissioning | Verify the COM selection, automatic reset handshake, wrong Wi-Fi password, correct Wi-Fi on the Galaxy hotspot, invalid or expired pairing codes, USB unplug recovery, and live telemetry with USB still supplying power. |
| First boot and fallback access | Find the unique hotspot, reject an incorrect password, then open the captive page or browse to the manual address. From the station LAN, the portal should be inaccessible. |
| Scan and test Wi-Fi | Select a discovered network and test a hidden SSID manually. Try a wrong password and verify saved settings still work after timeout or restart. |
| Pairing | Try an incorrect or expired code, then a valid code. Test duplicate hardware registration, device disabling, and re-pairing through the same UUID. |
| Persistence | Reset the board, then disconnect and reconnect battery power. Expect telemetry to resume without a setup hotspot. |
| Settings without reflashing | Change the Wi-Fi network and verify the same device registration. Change the backend, pair again, and verify the new server receives telemetry. |
| Physical setup and reset | Check short, five-second and fifteen-second presses. Let a reset confirmation expire, then repeat and confirm it. Verify settings are cleared only after confirmation. |
| Sensors and recovery | Check vibration-only operation, unplug sensors, cut Wi-Fi and stop the backend temporarily. Restore service and verify telemetry resumes with no fabricated sensor values or automatic setup hotspot. |
| Revocation and identical builds | Revoke a credential and verify readings stop until re-pairing. Flash the same binary on a second board and verify independent hotspot passwords, identities and registrations. |

Arduino compilation and automated software tests are separate from these bench checks. Actual wireless range, power-cycle behavior, sensor response and continuous telemetry still require physical verification.

### INMP441 acoustic upgrade

The `monitoring-0.6` firmware reads stereo Philips I²S at 16 kHz and selects channel 1 for the verified L/R-to-GND wiring. It removes pending DMA audio before collecting 4,000 fresh frames. RMS and peak use the full DC-corrected 250 ms window. Dominant frequency uses a centered 512-sample Hann window. The serial output reports both channels' signed 24-bit ranges and capture status. The second slot may be constant zero. A constant selected slot or incomplete capture is unavailable. Quiet audio can still be reported when the selected slot has measurable variation.

Corrected readings carry `status.acousticProfile=inmp441-stereo-24-v1`. Unmarked physical acoustic readings remain in raw history and exports. Current charts, physical acoustic hourly averages and analysis exclude them. Existing approved acoustic baselines need a fresh learning session after upgrading. Temperature and vibration profiles can still be used.

Upload with flash erase disabled. On your hardware, compare the two printed channel ranges and RMS against the diagnostic sketch with the same sound source. Confirm acoustic telemetry arrives and learn a new baseline at normal operating load. RMS and peak are relative full-scale amplitudes.
