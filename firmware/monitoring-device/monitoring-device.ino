#include <ArduinoJson.h>
#include <DallasTemperature.h>
#include <HTTPClient.h>
#include <OneWire.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <driver/i2s.h>
#include <esp_system.h>
#include <sys/time.h>
#include <time.h>
#include "local_config.h"

constexpr int VIBRATION_SAMPLES = 128;
constexpr int AUDIO_SAMPLES = 256;
constexpr int VIBRATION_HZ = 250;
constexpr int AUDIO_HZ = 16000;

OneWire oneWire(4);
DallasTemperature temperature(&oneWire);
Preferences preferences;
String credential;
String hardwareId;
String pending;
uint32_t nextSend = 0;
uint32_t nextWifiAttempt = 0;
uint32_t nextDiagnostic = 0;
uint32_t pendingSince = 0;
uint32_t sequence = 0;
int previousWifi = -1;
unsigned retries = 0;
uint8_t mpuAddress = 0;
DeviceAddress probe;
bool probeDetected = false;
bool audioReady = false;
bool pairingBlocked = false;
bool configured = false;
bool legacyCredential = false;
bool clockReported = false;
float previousTemperature = NAN;
uint32_t previousTemperatureAt = 0;

static_assert(TELEMETRY_INTERVAL_MS >= 500 && TELEMETRY_INTERVAL_MS <= 60000,
              "Choose a telemetry interval between 500 and 60000 ms");

struct Features {
  float rms;
  float peak;
  float frequency;
  float crest;
};

Features summarize(float *signal, int count, int sampleRate);

// Bounded direct DFT over one short, Hann-windowed sample.
Features summarize(float *signal, int count, int sampleRate) {
  float mean = 0;
  for (int i = 0; i < count; ++i) mean += signal[i] / count;
  float square = 0;
  float peak = 0;
  for (int i = 0; i < count; ++i) {
    signal[i] -= mean;
    square += signal[i] * signal[i];
    peak = max(peak, abs(signal[i]));
    signal[i] *= 0.5f - 0.5f * cosf(2 * PI * i / (count - 1));
  }
  float bestPower = 0;
  int bestBin = 0;
  for (int bin = 1; bin < count / 2; ++bin) {
    const float angle = 2 * PI * bin / count;
    const float cosine = cosf(angle);
    const float sine = sinf(angle);
    float c = 1, s = 0, real = 0, imaginary = 0;
    for (int i = 0; i < count; ++i) {
      real += signal[i] * c;
      imaginary += signal[i] * s;
      const float next = c * cosine - s * sine;
      s = c * sine + s * cosine;
      c = next;
    }
    const float power = real * real + imaginary * imaginary;
    if (power > bestPower) {
      bestPower = power;
      bestBin = bin;
    }
  }
  const float rms = sqrtf(square / count);
  return {rms, peak, float(bestBin * sampleRate) / count, rms > 0 ? peak / rms : 0};
}

bool writeMpu(uint8_t address, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool detectMpu() {
  for (uint8_t address : {0x68, 0x69}) {
    Wire.beginTransmission(address);
    Wire.write(0x75);  // WHO_AM_I
    if (Wire.endTransmission(false) != 0 ||
        Wire.requestFrom(address, uint8_t(1)) != 1 || Wire.read() != 0x68) continue;
    if (!writeMpu(address, 0x6B, 0x01)) continue;  // Wake and select PLL clock.
    delay(30);
    if (!writeMpu(address, 0x1A, 0x02) || !writeMpu(address, 0x19, 3) ||
        !writeMpu(address, 0x1C, 0x00)) continue;  // 94 Hz DLPF, 250 Hz, ±2g.
    mpuAddress = address;
    Serial.printf("MPU6050 detected at 0x%02X\n", address);
    return true;
  }
  return false;
}

bool accelerometer(float axes[3]) {
  Wire.beginTransmission(mpuAddress);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(mpuAddress, uint8_t(6)) != 6) return false;
  for (int i = 0; i < 3; ++i) {
    const uint8_t high = Wire.read();
    const uint8_t low = Wire.read();
    const int16_t raw = int16_t((uint16_t(high) << 8) | low);
    if (raw == INT16_MAX || raw == INT16_MIN) return false;
    axes[i] = raw * (9.80665f / 16384.0f);
  }
  return true;
}

void vibration(JsonDocument &payload) {
  if (!ENABLE_VIBRATION_SENSOR) return;
  if (!mpuAddress && !detectMpu()) {
    Serial.println("MPU6050 unavailable. Check 3.3 V, ground and GPIO 21/22.");
    return;
  }
  float x[VIBRATION_SAMPLES], y[VIBRATION_SAMPLES], z[VIBRATION_SAMPLES];
  float mean[3] = {};
  uint32_t next = micros();
  for (int i = 0; i < VIBRATION_SAMPLES; ++i) {
    while (int32_t(micros() - next) < 0) delayMicroseconds(50);
    next += 1000000 / VIBRATION_HZ;
    float axes[3];
    if (!accelerometer(axes)) {
      Serial.println("MPU6050 sample invalid (I2C failure or clipping). Omitting this window.");
      mpuAddress = 0;
      return;
    }
    x[i] = axes[0]; y[i] = axes[1]; z[i] = axes[2];
    for (int axis = 0; axis < 3; ++axis) mean[axis] += axes[axis] / VIBRATION_SAMPLES;
  }
  float dominant[VIBRATION_SAMPLES];
  float energy[3] = {};
  float square = 0, peak = 0;
  for (int i = 0; i < VIBRATION_SAMPLES; i++) {
    x[i] -= mean[0]; y[i] -= mean[1]; z[i] -= mean[2];
    energy[0] += x[i] * x[i]; energy[1] += y[i] * y[i]; energy[2] += z[i] * z[i];
    const float magnitude = sqrtf(x[i] * x[i] + y[i] * y[i] + z[i] * z[i]);
    square += magnitude * magnitude;
    peak = max(peak, magnitude);
  }
  const float *axis = energy[0] >= energy[1] && energy[0] >= energy[2] ? x : (energy[1] >= energy[2] ? y : z);
  memcpy(dominant, axis, sizeof(dominant));
  const Features spectrum = summarize(dominant, VIBRATION_SAMPLES, VIBRATION_HZ);
  const float rms = sqrtf(square / VIBRATION_SAMPLES);
  auto out = payload["vibration"].to<JsonObject>();
  out["x"] = x[VIBRATION_SAMPLES - 1];
  out["y"] = y[VIBRATION_SAMPLES - 1];
  out["z"] = z[VIBRATION_SAMPLES - 1];
  out["vibrationRms"] = rms;
  out["peak"] = peak;
  if (spectrum.frequency > 0) out["frequencyHz"] = spectrum.frequency;
  if (rms > 0) out["crestFactor"] = peak / rms;
  Serial.printf("MPU6050 AC X/Y/Z %.3f / %.3f / %.3f m/s^2, RMS %.3f m/s^2",
                x[VIBRATION_SAMPLES - 1], y[VIBRATION_SAMPLES - 1], z[VIBRATION_SAMPLES - 1], rms);
  if (spectrum.frequency > 0) Serial.printf(", dominant %.2f Hz", spectrum.frequency);
  else Serial.print(", no dominant frequency");
  Serial.println();
}

void microphone(JsonDocument &payload) {
  if (!audioReady) return;
  int32_t frames[AUDIO_SAMPLES];
  size_t bytes = 0;
  if (i2s_read(I2S_NUM_0, frames, sizeof(frames), &bytes, pdMS_TO_TICKS(50)) != ESP_OK || bytes != sizeof(frames)) {
    Serial.println("INMP441 sample read failed.");
    return;
  }
  float signal[AUDIO_SAMPLES];
  bool hasVariation = false;
  for (int i = 0; i < AUDIO_SAMPLES; ++i) {
    signal[i] = frames[i] / 2147483648.0f;
    hasVariation |= frames[i] != frames[0];
  }
  if (!hasVariation) {
    Serial.println("INMP441 stream is constant. Check wiring and channel select.");
    return;
  }
  const Features features = summarize(signal, AUDIO_SAMPLES, AUDIO_HZ);
  auto out = payload["sound"].to<JsonObject>();
  out["soundRms"] = features.rms;
  out["peak"] = features.peak;
  if (features.frequency > 0) out["frequencyHz"] = features.frequency;
  if (features.rms > 0) out["crestFactor"] = features.crest;
  Serial.printf("INMP441 relative RMS %.5f\n", features.rms);
}

String eventId() {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  char buffer[37];
  snprintf(buffer, sizeof(buffer), "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
           bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]);
  return buffer;
}

int post(const char *path, const String &json, bool authenticated, String *response) {
  WiFiClient plain;
  WiFiClientSecure tls;
  HTTPClient http;
  const String url = String(API_ORIGIN) + path;
  bool started;
  if (url.startsWith("https://")) {
    tls.setCACert(ROOT_CA);
    started = http.begin(tls, url);
  } else {
    started = ENABLE_LOCAL_HTTP && http.begin(plain, url);
  }
  if (!started) return -1;
  http.setConnectTimeout(3500);
  http.setTimeout(3500);
  http.addHeader("Content-Type", "application/json");
  if (authenticated) http.addHeader("Authorization", "Bearer " + credential);
  const int status = http.POST(json);
  if (response && status >= 200 && status < 300) *response = http.getString();
  http.end();
  return status;
}

bool transientFailure(int status) {
  return status < 0 || status == 408 || status == 429 || status >= 500;
}

bool saveCredential() {
  JsonDocument result;
  result["deviceId"] = DEVICE_ID;
  result["origin"] = API_ORIGIN;
  result["credential"] = credential;
  String stored;
  serializeJson(result, stored);
  if (preferences.putString("device-auth", stored) == 0) return false;
  preferences.remove("device-key");
  return true;
}

bool pairDevice() {
  if (pairingBlocked) return false;
  if (!strlen(PAIRING_CODE)) {
    Serial.println("Pairing required. Generate a pairing code in MachineIOT.");
    pairingBlocked = true;
    return false;
  }
  JsonDocument request;
  request["deviceId"] = DEVICE_ID;
  request["hardwareId"] = hardwareId;
  request["code"] = PAIRING_CODE;
  String json, response;
  serializeJson(request, json);
  Serial.println("Requesting device pairing...");
  const int status = post("/api/iot/claim", json, false, &response);
  Serial.printf("Pairing response: %d\n", status);
  if (status < 200 || status >= 300) {
    pairingBlocked = !transientFailure(status);
    Serial.println(pairingBlocked ? "Pairing rejected. Verify UUID and hardware registration, then issue a fresh code."
                                  : "Pairing transport/server error. Check LAN IP, firewall or HTTPS CA if it persists.");
    return false;
  }
  JsonDocument result;
  if (deserializeJson(result, response) || result["deviceId"].as<String>() != DEVICE_ID ||
      !result["credential"].is<const char *>() || !strlen(result["credential"].as<const char *>())) {
    Serial.println("Invalid pairing response. Issue a new pairing code.");
    pairingBlocked = true;
    return false;
  }
  credential = result["credential"].as<String>();
  if (saveCredential()) Serial.println("Pairing complete. Device credential saved.");
  else Serial.println("Paired but credential storage failed. Check flash/NVS before reboot.");
  return true;
}

void configureMicrophone() {
  if (!ENABLE_MICROPHONE) {
    Serial.println("INMP441 disabled.");
    return;
  }
  i2s_config_t config = {};
  config.mode = i2s_mode_t(I2S_MODE_MASTER | I2S_MODE_RX);
  config.sample_rate = AUDIO_HZ;
  config.bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT;
  config.channel_format = I2S_CHANNEL_FMT_ONLY_LEFT;
  config.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  config.dma_buf_count = 4;
  config.dma_buf_len = AUDIO_SAMPLES;
  i2s_pin_config_t pins = {};
  pins.mck_io_num = I2S_PIN_NO_CHANGE;
  pins.bck_io_num = 26;
  pins.ws_io_num = 25;
  pins.data_out_num = I2S_PIN_NO_CHANGE;
  pins.data_in_num = 33;
  audioReady = i2s_driver_install(I2S_NUM_0, &config, 0, nullptr) == ESP_OK;
  if (audioReady && i2s_set_pin(I2S_NUM_0, &pins) != ESP_OK) {
    i2s_driver_uninstall(I2S_NUM_0);
    audioReady = false;
  }
  Serial.println(audioReady ? "INMP441 I2S ready. Sensor presence is checked when sampling."
                            : "INMP441 I2S setup failed.");
}

bool detectProbe() {
  temperature.begin();
  temperature.setWaitForConversion(false);
  if (!temperature.getAddress(probe, 0) || probe[0] != 0x28) {
    Serial.println("DS18B20 unavailable. Check GPIO 4 and the external 4.7 kOhm pull-up.");
    return false;
  }
  temperature.setResolution(probe, 12);
  Serial.println("DS18B20 detected.");
  return true;
}

void collectTemperature(JsonDocument &payload, bool converting, uint32_t started) {
  if (!converting) return;
  while (!temperature.isConversionComplete() && millis() - started < 800) delay(10);
  const float surface = temperature.isConversionComplete() ? temperature.getTempC(probe) : NAN;
  if (!isfinite(surface) || surface < -55 || surface > 125) {
    Serial.println("DS18B20 conversion/read failed. Omitting temperature.");
    previousTemperature = NAN;
    probeDetected = false;
    return;
  }
  auto out = payload["temperature"].to<JsonObject>();
  out["temperatureC"] = surface;
  const uint32_t measured = millis();
  const uint32_t elapsed = measured - previousTemperatureAt;
  if (isfinite(previousTemperature) && elapsed > 0 && elapsed <= 3 * TELEMETRY_INTERVAL_MS) {
    out["rateCPerMinute"] = (surface - previousTemperature) * 60000.0f / elapsed;
  }
  previousTemperature = surface;
  previousTemperatureAt = measured;
  Serial.printf("DS18B20 surface %.2f C\n", surface);
}

bool localOrigin(const String &origin) {
  if (!ENABLE_LOCAL_HTTP || !origin.startsWith("http://")) return false;
  String authority = origin.substring(7);
  const int colon = authority.indexOf(':');
  if (colon >= 0) {
    const String port = authority.substring(colon + 1);
    if (port.isEmpty() || port.length() > 5) return false;
    for (unsigned i = 0; i < port.length(); ++i) {
      if (port[i] < '0' || port[i] > '9') return false;
    }
    if (port.toInt() < 1 || port.toInt() > 65535) return false;
    authority = authority.substring(0, colon);
  }
  IPAddress ip;
  return ip.fromString(authority.c_str()) &&
      (ip[0] == 10 || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31) || (ip[0] == 192 && ip[1] == 168));
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  uint8_t mac[6];
  if (esp_read_mac(mac, ESP_MAC_WIFI_STA) == ESP_OK) {
    char identifier[19];
    snprintf(identifier, sizeof(identifier), "ESP32-%02X%02X%02X%02X%02X%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    hardwareId = identifier;
    Serial.printf("Hardware identifier: %s\n", identifier);
  } else {
    Serial.println("Failed to read Wi-Fi station MAC.");
  }
  const String origin(API_ORIGIN);
  const bool https = origin.startsWith("https://") && strlen(ROOT_CA);
  const bool local = localOrigin(origin);
  configured = hardwareId.length() && strlen(DEVICE_ID) == 36 && strlen(WIFI_SSID)
      && !origin.endsWith("/") && (https || local);
  if (!configured) {
    Serial.println("Check local_config.h: device UUID, Wi-Fi SSID, and HTTPS CA or explicit local HTTP.");
    return;
  }
  if (local) Serial.println("Local HTTP enabled. Use a trusted development LAN only.");
  if (ENABLE_VIBRATION_SENSOR) {
    Wire.begin(21, 22, 400000);
    Wire.setTimeOut(25);
    if (!detectMpu()) Serial.println("MPU6050 not detected at startup. Will retry.");
  } else Serial.println("MPU6050 disabled.");
  if (ENABLE_TEMPERATURE_SENSOR) probeDetected = detectProbe();
  else Serial.println("DS18B20 disabled.");
  configureMicrophone();

  if (!preferences.begin("machineiot", false)) {
    Serial.println("Device credential storage unavailable. Check flash/NVS.");
    configured = false;
    return;
  }
  const String stored = preferences.getString("device-auth", "");
  JsonDocument saved;
  if (stored.length() && !deserializeJson(saved, stored) &&
      saved["deviceId"].as<String>() == DEVICE_ID && saved["origin"].as<String>() == API_ORIGIN) {
    credential = saved["credential"].as<String>();
  } else if (!stored.length() && https) {
    credential = preferences.getString("device-key", "");  // The old sketch only supported HTTPS.
    legacyCredential = credential.length() > 0;
  }
  if (credential.length()) Serial.println("Using the stored device credential.");
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  nextWifiAttempt = millis() + 15000;
}

bool networkReady() {
  const int state = WiFi.status();
  if (state != previousWifi) {
    previousWifi = state;
    Serial.printf("Wi-Fi status: %d\n", state);
    if (state == WL_CONNECTED) {
      Serial.print("Assigned IP: ");
      Serial.println(WiFi.localIP());
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    }
  }
  if (state == WL_CONNECTED) return true;
  if (int32_t(millis() - nextWifiAttempt) >= 0) {
    nextWifiAttempt = millis() + 15000;
    Serial.println("Waiting for Wi-Fi. Check the 2.4 GHz network and reconnecting...");
    WiFi.reconnect();
  }
  return false;
}

void capture(const timeval &now) {
  JsonDocument payload;
  struct tm utc {};
  const time_t epoch = now.tv_sec;
  gmtime_r(&epoch, &utc);
  char seconds[24], timestamp[32];
  strftime(seconds, sizeof(seconds), "%Y-%m-%dT%H:%M:%S", &utc);
  snprintf(timestamp, sizeof(timestamp), "%s.%03uZ", seconds, unsigned(now.tv_usec / 1000));
  payload["deviceId"] = DEVICE_ID;
  payload["eventId"] = eventId();
  payload["sequence"] = sequence++;
  payload["schemaVersion"] = 1;
  payload["measuredAt"] = timestamp;
  const uint32_t started = millis();
  bool converting = false;
  if (ENABLE_TEMPERATURE_SENSOR) {
    if (!probeDetected) probeDetected = detectProbe();
    if (probeDetected) {
      converting = temperature.requestTemperaturesByAddress(probe);
      if (!converting) {
        Serial.println("DS18B20 conversion could not start.");
        probeDetected = false;
        previousTemperature = NAN;
      }
    }
  }
  vibration(payload);
  microphone(payload);
  collectTemperature(payload, converting, started);
  payload["status"]["firmware"] = "monitoring-0.2";
  const long rssi = WiFi.RSSI();
  if (rssi < 0 && rssi >= -127) payload["status"]["rssi"] = rssi;
  if (payload["vibration"].isNull() && payload["temperature"].isNull() && payload["sound"].isNull()) {
    Serial.println("No valid sensors in this window. Sending status only.");
  }
  pending = "";
  serializeJson(payload, pending);
  pendingSince = millis();
  retries = 0;
}

void loop() {
  delay(20);
  if (!configured || !networkReady() || int32_t(millis() - nextSend) < 0) return;
  timeval now = {};
  gettimeofday(&now, nullptr);
  if (now.tv_sec < 1700000000) {
    if (int32_t(millis() - nextDiagnostic) >= 0) {
      nextDiagnostic = millis() + 10000;
      Serial.println("Waiting for UTC time. Check internet access and NTP.");
    }
    return;
  }
  if (!clockReported) {
    Serial.println("UTC clock synchronized.");
    clockReported = true;
  }
  nextSend = millis() + TELEMETRY_INTERVAL_MS;
  if (credential.isEmpty() && !pairDevice()) return;
  if (pending.length() && millis() - pendingSince > 30000) {
    pending = "";
    Serial.println("Expired retry window. Taking a fresh measurement.");
  }
  if (pending.isEmpty()) {
    gettimeofday(&now, nullptr);
    capture(now);
  }
  const int status = post("/api/iot/telemetry", pending, true, nullptr);
  Serial.printf("Telemetry response: %d\n", status);
  if (status >= 200 && status < 300) {
    Serial.println("Telemetry accepted.");
    if (legacyCredential && saveCredential()) {
      Serial.println("Stored credential updated for this device UUID and origin.");
      legacyCredential = false;
    }
    pending = "";
  } else if (status == 401) {
    preferences.remove("device-auth");
    preferences.remove("device-key");
    credential = "";
    pending = "";
    pairingBlocked = true;
    Serial.println("Credential rejected. Check device status, issue a fresh pairing code and upload again.");
  } else if (transientFailure(status) && retries < 3) {
    nextSend = millis() + (2000UL << retries++);
    Serial.println("Transient error. Retrying the same telemetry event.");
  } else {
    pending = "";
    Serial.println(status == 409 ? "Reading rejected. Assign the device to a machine and check UTC time."
                                : "Reading discarded. Check backend health, clock and network settings.");
  }
}
