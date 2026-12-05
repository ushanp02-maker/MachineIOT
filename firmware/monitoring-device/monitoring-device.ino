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
#include <time.h>
#include "local_config.h"

constexpr uint8_t MPU = 0x68;
constexpr int VIBRATION_SAMPLES = 128;
constexpr int AUDIO_SAMPLES = 256;
constexpr int VIBRATION_HZ = 250;
constexpr int AUDIO_HZ = 16000;

OneWire oneWire(4);
DallasTemperature temperature(&oneWire);
Preferences preferences;
String credential;
uint32_t nextSend = 0;
uint32_t sequence = 0;
bool audioReady = false;

struct Features {
  float rms;
  float peak;
  float frequency;
  float crest;
};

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

bool accelerometer(float axes[3]) {
  Wire.beginTransmission(MPU);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(int(MPU), 6) != 6) return false;
  for (int i = 0; i < 3; ++i) {
    const uint8_t high = Wire.read();
    const uint8_t low = Wire.read();
    const int16_t raw = int16_t((uint16_t(high) << 8) | low);
    axes[i] = raw * (9.80665f / 16384.0f);
  }
  return true;
}

void vibration(JsonDocument &payload) {
  float x[VIBRATION_SAMPLES], y[VIBRATION_SAMPLES], z[VIBRATION_SAMPLES];
  float mean[3] = {};
  uint32_t next = micros();
  for (int i = 0; i < VIBRATION_SAMPLES; ++i) {
    while (int32_t(micros() - next) < 0) delayMicroseconds(50);
    next += 1000000 / VIBRATION_HZ;
    float axes[3];
    if (!accelerometer(axes)) return;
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
  out["frequencyHz"] = spectrum.frequency;
  if (rms > 0) out["crestFactor"] = peak / rms;
}

void microphone(JsonDocument &payload) {
  if (!audioReady) return;
  int32_t frames[AUDIO_SAMPLES];
  size_t bytes = 0;
  if (i2s_read(I2S_NUM_0, frames, sizeof(frames), &bytes, pdMS_TO_TICKS(50)) != ESP_OK || bytes != sizeof(frames)) return;
  float signal[AUDIO_SAMPLES];
  bool hasSignal = false;
  for (int i = 0; i < AUDIO_SAMPLES; ++i) {
    signal[i] = frames[i] / 2147483648.0f;
    hasSignal |= frames[i] != 0;
  }
  if (!hasSignal) return;
  const Features features = summarize(signal, AUDIO_SAMPLES, AUDIO_HZ);
  auto out = payload["sound"].to<JsonObject>();
  out["soundRms"] = features.rms;
  out["peak"] = features.peak;
  out["frequencyHz"] = features.frequency;
  if (features.rms > 0) out["crestFactor"] = features.crest;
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

int post(const char *path, JsonDocument &payload, String *response = nullptr) {
  WiFiClientSecure tls;
  tls.setCACert(ROOT_CA);
  HTTPClient http;
  http.setTimeout(4000);
  if (!http.begin(tls, String(API_ORIGIN) + path)) return -1;
  http.addHeader("Content-Type", "application/json");
  if (credential.length()) http.addHeader("Authorization", "Bearer " + credential);
  String json;
  serializeJson(payload, json);
  const int status = http.POST(json);
  if (response && status >= 200 && status < 300) *response = http.getString();
  http.end();
  return status;
}

void setup() {
  Wire.begin(21, 22, 400000);
  Wire.beginTransmission(MPU);
  Wire.write(0x6B);
  Wire.write(0);
  Wire.endTransmission();
  temperature.begin();
  temperature.setWaitForConversion(false);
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
  audioReady = i2s_driver_install(I2S_NUM_0, &config, 0, nullptr) == ESP_OK
      && i2s_set_pin(I2S_NUM_0, &pins) == ESP_OK;
  preferences.begin("machineiot", false);
  credential = preferences.getString("device-key", "");
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org");
}

void loop() {
  if (int32_t(millis() - nextSend) < 0) {
    delay(20);
    return;
  }
  nextSend = millis() + TELEMETRY_INTERVAL_MS;
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    return;
  }
  time_t now = time(nullptr);
  if (now < 1700000000) return;
  if (credential.isEmpty()) {
    if (!strlen(PAIRING_CODE)) return;
    JsonDocument pairing;
    pairing["deviceId"] = DEVICE_ID;
    char hardware[13];
    snprintf(hardware, sizeof(hardware), "%012llx", (unsigned long long)ESP.getEfuseMac());
    pairing["hardwareId"] = hardware;
    pairing["code"] = PAIRING_CODE;
    String response;
    const int result = post("/api/iot/claim", pairing, &response);
    if (result < 200 || result >= 300) return;
    JsonDocument parsed;
    if (deserializeJson(parsed, response)) return;
    credential = parsed["credential"].as<String>();
    if (credential.isEmpty()) return;
    preferences.putString("device-key", credential);
  }

  JsonDocument payload;
  struct tm utc {};
  gmtime_r(&now, &utc);
  char timestamp[24];
  strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", &utc);
  payload["deviceId"] = DEVICE_ID;
  payload["eventId"] = eventId();
  payload["sequence"] = sequence++;
  payload["schemaVersion"] = 1;
  payload["measuredAt"] = timestamp;
  const uint32_t conversionStarted = millis();
  temperature.requestTemperatures();
  vibration(payload);
  microphone(payload);
  while (!temperature.isConversionComplete() && millis() - conversionStarted < 800) delay(20);
  if (temperature.isConversionComplete() && temperature.getDeviceCount() > 0) {
    const float surface = temperature.getTempCByIndex(0);
    if (surface != DEVICE_DISCONNECTED_C && surface >= -55 && surface <= 125) {
      payload["temperature"]["temperatureC"] = surface;
    }
  }
  payload["status"]["firmware"] = "monitoring-example-0.1";
  payload["status"]["rssi"] = WiFi.RSSI();
  const int result = post("/api/iot/telemetry", payload);
  if (result == 401) {
    // A replacement pairing code must be supplied by an administrator.
    preferences.remove("device-key");
    credential = "";
  }
}
