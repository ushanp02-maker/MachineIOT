# Detachable monitoring device

| Sensor | Connection |
| --- | --- |
| MPU6050 GY-521 | 3.3 V, GND, SDA GPIO 21, SCL GPIO 22 |
| DS18B20 | 3.3 V, GND, DATA GPIO 4 with 4.7 kΩ pull-up to 3.3 V |
| INMP441 | 3.3 V, GND, SCK GPIO 26, WS GPIO 25, SD GPIO 33, L/R GND |

Create a physical monitoring device in **IoT devices**, assign its machine, and copy the one-time code locally. Use the ESP32 eFuse MAC only as the hardware identifier. The backend issues a separate device credential and can explicitly revoke it. Set up synchronized UTC time and a trusted HTTPS server certificate. Copy `local_config.example.h` to the ignored `local_config.h` and fill in your local Wi-Fi, endpoint, device ID, pairing code, and trust anchor. The example uses Arduino ESP32 2.0.17, ArduinoJson 7, OneWire, and DallasTemperature.

The sketch wakes the vibration sensor and reports AC acceleration RMS, peak, and dominant frequency. It reports Celsius from the contact probe and relative microphone amplitude when valid samples are present. It leaves battery absent. Future firmware should use secured device provisioning with encrypted flash, durable retry with a retained event ID, measured sample timing, temperature aggregates, and acoustic spectral centroid and band energy.

The hardware has not been compiled or commissioned here. Test each sensor independently, confirm units and orientation, evaluate dynamic range and aliasing, compare time synchronization to a reference clock, and run representative calibration across nominal operating loads. Keep simulator controls and labels outside the monitor and live prediction pipeline.
