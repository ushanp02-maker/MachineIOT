#pragma once

// Copy to local_config.h. Keep real values in that ignored file.
#define WIFI_SSID ""
#define WIFI_PASSWORD ""
#define API_ORIGIN "https://monitoring.example"  // Scheme, host and optional port. No trailing slash.
#define DEVICE_ID ""                            // MachineIOT application UUID, not the station MAC.
#define PAIRING_CODE ""                         // One-time code. Clear after pairing.
#define TELEMETRY_INTERVAL_MS 5000
#define ENABLE_VIBRATION_SENSOR 1
#define ENABLE_TEMPERATURE_SENSOR 0             // Enable after installing the external pull-up.
#define ENABLE_MICROPHONE 0
#define ENABLE_LOCAL_HTTP 0                     // Trusted LAN only. Example origin: http://192.168.1.50:8086
#define ROOT_CA ""                              // PEM root CA for the production HTTPS server.
