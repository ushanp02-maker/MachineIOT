#include "AcousticWindow.h"
#include "MpuProfile.h"
#include <ArduinoJson.h>
#include <DallasTemperature.h>
#include <OneWire.h>
#include <WiFi.h>
#include <Wire.h>
#include <driver/i2s.h>
#include <esp_system.h>
#include <sys/time.h>
#include <time.h>
#include "Provisioning.h"

constexpr int VIBRATION_SAMPLES = 128;
constexpr int AUDIO_SAMPLES = 256;
constexpr int VIBRATION_HZ = mpu::sampleHz;
constexpr int AUDIO_HZ = acoustic::sampleRate;

OneWire oneWire(4);
DallasTemperature temperature(&oneWire);
Provisioning provisioning;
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
bool configured = false;
bool portalWasOpen = false;
uint32_t nextRejectedAttempt = 0;
bool clockReported = false;
float previousTemperature = NAN;
uint32_t previousTemperatureAt = 0;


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
    const uint8_t result = Wire.endTransmission(false);
    if (result != 0 || Wire.requestFrom(address, uint8_t(1)) != 1) {
      Serial.printf("MPU probe at 0x%02X: I2C read failed (status %u)\n", address, result);
      continue;
    }
    const uint8_t identity = Wire.read();
    const char *model = mpu::model(identity);
    if (!model) {
      Serial.printf("Unsupported MPU at 0x%02X, WHO_AM_I=0x%02X\n", address, identity);
      continue;
    }
    // Clock from gyro PLL, enable all axes, set 1 kHz internal rate and ±2g.
    if (!writeMpu(address, 0x6B, 0x01)) continue;
    delay(30);
    if (!writeMpu(address, 0x6C, 0x00) || !writeMpu(address, 0x1A, 0x02) ||
        !writeMpu(address, 0x19, mpu::sampleDivider) || !writeMpu(address, 0x1C, 0x00) ||
        (identity == mpu::MP6500 && !writeMpu(address, 0x1D, 0x02))) {
      Serial.printf("%s at 0x%02X: initialization failed\n", model, address);
      continue;
    }
    mpuAddress = address;
    provisioning.sensors.vibration = "Detected";
    Serial.printf("%s detected at 0x%02X, WHO_AM_I=0x%02X\n", model, address, identity);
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
    axes[i] = raw * (mpu::accelerationScale);
  }
  return true;
}

void vibration(JsonDocument &payload) {
  if (!provisioning.config.vibration) return;
  if (!mpuAddress && !detectMpu()) {
    provisioning.sensors.vibration = "Not detected";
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
      provisioning.sensors.vibration = "Invalid sample";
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
  provisioning.sensors.vibration = "Available";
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
  int32_t frames[128 * 2];
  size_t bytes = 0;
  // Drain the pending receiver queue, then wait through a DMA block boundary.
  // RX runs between telemetry events; reading immediately would start with older audio.
  bool drained = false;
  for (int attempt = 0; attempt < 16; ++attempt) {
    if (i2s_read(I2S_NUM_0, frames, sizeof(frames), &bytes, 0) != ESP_OK) break;
    if (!bytes) {
      drained = true;
      break;
    }
  }
  if (!drained) {
    provisioning.sensors.microphone = "DMA drain failed";
    Serial.println("INMP441 could not drain queued DMA audio.");
    return;
  }
  for (int discarded = 0; discarded < AUDIO_SAMPLES / 128; ++discarded) {
    if (i2s_read(I2S_NUM_0, frames, sizeof(frames), &bytes, pdMS_TO_TICKS(50)) != ESP_OK || bytes != sizeof(frames)) {
      provisioning.sensors.microphone = "DMA warm-up failed";
      Serial.println("INMP441 fresh audio did not arrive after DMA drain.");
      return;
    }
  }

  acoustic::Window window;
  float spectrum[acoustic::spectrumFrames];
  while (window.count < acoustic::windowFrames) {
    const size_t count = min(size_t(128), size_t(acoustic::windowFrames - window.count));
    const size_t wanted = count * 2 * sizeof(int32_t);
    if (i2s_read(I2S_NUM_0, frames, wanted, &bytes, pdMS_TO_TICKS(50)) != ESP_OK || bytes != wanted) {
      provisioning.sensors.microphone = "Read failed";
      Serial.printf("INMP441 incomplete capture at %u frames (%u/%u bytes).\n",
                    window.count, unsigned(bytes), unsigned(wanted));
      return;
    }
    for (size_t i = 0; i < count; ++i) window.add(frames + i * 2, spectrum);
  }
  Serial.printf("INMP441 %u frames, 24-bit ch1 [%ld,%ld], ch2 [%ld,%ld]\n",
                window.count, long(window.low), long(window.high), long(window.spareLow), long(window.spareHigh));
  if (!window.valid()) {
    provisioning.sensors.microphone = "No valid signal";
    Serial.println("INMP441 active channel constant. Check channel order, data, clock and L/R wiring.");
    return;
  }
  const double rms = window.rms();
  const double peak = window.peak();
  bool spectrumVaries = false;
  for (uint16_t i = 1; i < acoustic::spectrumFrames; ++i) spectrumVaries |= spectrum[i] != spectrum[0];
  const float frequency = spectrumVaries ? summarize(spectrum, acoustic::spectrumFrames, AUDIO_HZ).frequency : 0;
  provisioning.sensors.microphone = "Available";
  auto out = payload["sound"].to<JsonObject>();
  out["soundRms"] = rms;
  out["peak"] = peak;
  if (frequency > 0) out["frequencyHz"] = frequency;
  if (rms > 0) out["crestFactor"] = peak / rms;
  payload["status"]["acousticProfile"] = acoustic::profile;
  Serial.printf("INMP441 fresh RMS %.9g, peak %.9g, dominant %.1f Hz\n", rms, peak, frequency);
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

bool transientFailure(int status) {
  return status < 0 || status == 408 || status == 429 || status >= 500;
}

void configureMicrophone() {
  if (!provisioning.config.microphone) {
    Serial.println("INMP441 disabled.");
    return;
  }
  i2s_config_t config = {};
  config.mode = i2s_mode_t(I2S_MODE_MASTER | I2S_MODE_RX);
  config.sample_rate = AUDIO_HZ;
  config.bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT;
  config.channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT;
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
  provisioning.sensors.microphone = audioReady ? "Awaiting valid audio" : "I2S setup failed";
  Serial.println(audioReady ? "INMP441 stereo I2S ready at 16000 Hz. Channel 1 selected."
                            : "INMP441 I2S setup failed.");
}

bool detectProbe() {
  temperature.begin();
  temperature.setWaitForConversion(false);
  if (!temperature.getAddress(probe, 0) || probe[0] != 0x28) {
    provisioning.sensors.temperature = "Not detected";
    Serial.println("DS18B20 unavailable. Check GPIO 4 and the external 4.7 kOhm pull-up.");
    return false;
  }
  temperature.setResolution(probe, 12);
  provisioning.sensors.temperature = "Detected";
  Serial.println("DS18B20 detected.");
  return true;
}

void collectTemperature(JsonDocument &payload, bool converting, uint32_t started) {
  if (!converting) return;
  while (!temperature.isConversionComplete() && millis() - started < 800) delay(10);
  const float surface = temperature.isConversionComplete() ? temperature.getTempC(probe) : NAN;
  if (!isfinite(surface) || surface < -55 || surface > 125) {
    provisioning.sensors.temperature = "Invalid sample";
    Serial.println("DS18B20 conversion/read failed. Omitting temperature.");
    previousTemperature = NAN;
    probeDetected = false;
    return;
  }
  provisioning.sensors.temperature = "Available";
  auto out = payload["temperature"].to<JsonObject>();
  out["temperatureC"] = surface;
  const uint32_t measured = millis();
  const uint32_t elapsed = measured - previousTemperatureAt;
  if (isfinite(previousTemperature) && elapsed > 0 && elapsed <= 3 * provisioning.config.interval) {
    out["rateCPerMinute"] = (surface - previousTemperature) * 60000.0f / elapsed;
  }
  previousTemperature = surface;
  previousTemperatureAt = measured;
  Serial.printf("DS18B20 surface %.2f C\n", surface);
}

void setup() {
  Serial.setRxBufferSize(8192);
  Serial.begin(115200);
  pinMode(13, INPUT_PULLUP);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  provisioning.hardwareId = stationHardwareId();
  if (provisioning.hardwareId.isEmpty() || !provisioning.storage.begin()) {
    Serial.println("Device identity or NVS unavailable. Check board and flash.");
    provisioning.hardwareId = "";
    return;
  }
  Serial.printf("Hardware identifier: %s; firmware %s\n", provisioning.hardwareId.c_str(), FIRMWARE_VERSION);
  configured = provisioning.storage.load(provisioning.config);
  provisioning.setSaved(configured);

  if (provisioning.config.vibration) {
    Wire.begin(21, 22, 100000);
    Wire.setTimeOut(25);
    if (!detectMpu()) provisioning.sensors.vibration = "Not detected";
  }
  if (provisioning.config.temperature) probeDetected = detectProbe();
  configureMicrophone();

  if (!configured) {
    provisioning.config = DeviceConfig();
    if (!provisioning.storage.hasSavedConfig()) provisioning.start();
    else Serial.println("Saved settings could not be loaded. Hold GPIO 13 to enter setup.");
    return;
  }
  WiFi.setAutoReconnect(true);
  WiFi.begin(provisioning.config.ssid.c_str(), provisioning.config.password.c_str());
  nextWifiAttempt = millis() + 15000;
  if (provisioning.config.credential.isEmpty()) Serial.println("No credential stored. Hold GPIO 13 to pair.");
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
  payload["deviceId"] = provisioning.config.deviceId;
  payload["eventId"] = eventId();
  payload["sequence"] = sequence++;
  payload["schemaVersion"] = 1;
  payload["measuredAt"] = timestamp;
  const uint32_t started = millis();
  bool converting = false;
  if (provisioning.config.temperature) {
    if (!probeDetected) probeDetected = detectProbe();
    if (probeDetected) {
      converting = temperature.requestTemperaturesByAddress(probe);
      if (!converting) {
        provisioning.sensors.temperature = "Conversion failed";
        Serial.println("DS18B20 conversion could not start.");
        probeDetected = false;
        previousTemperature = NAN;
      }
    }
  }
  vibration(payload);
  microphone(payload);
  collectTemperature(payload, converting, started);
  payload["status"]["firmware"] = FIRMWARE_VERSION;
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
  if (provisioning.hardwareId.isEmpty()) return;
  provisioning.button();
  provisioning.poll();
  if (provisioning.running()) {
    if (!portalWasOpen) {
      pending = "";
      previousTemperature = NAN;
    }
    portalWasOpen = true;
    return;
  }
  if (!configured || !networkReady() || provisioning.config.credential.isEmpty() ||
      int32_t(millis() - nextSend) < 0 ||
      (provisioning.credentialRejected && int32_t(millis() - nextRejectedAttempt) < 0)) return;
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
  nextSend = millis() + provisioning.config.interval;
  if (pending.length() && millis() - pendingSince > 30000) {
    pending = "";
    Serial.println("Expired retry window. Taking a fresh measurement.");
  }
  if (pending.isEmpty()) {
    gettimeofday(&now, nullptr);
    capture(now);
  }
  const int status = backendPost(provisioning.config, "/api/iot/telemetry", pending, true);
  Serial.printf("Telemetry response: %d\n", status);
  if (status >= 200 && status < 300) {
    Serial.println("Telemetry accepted.");
    provisioning.credentialRejected = false;
    pending = "";
  } else if (status == 401 || status == 403) {
    provisioning.credentialRejected = true;
    nextRejectedAttempt = millis() + 60000;
    pending = "";
    Serial.println("Credential rejected or device disabled. Check MachineIOT or hold GPIO 13 to re-pair.");
  } else if (transientFailure(status) && retries < 3) {
    nextSend = millis() + (2000UL << retries++);
    Serial.println("Transient error. Retrying the same telemetry event.");
  } else {
    pending = "";
    Serial.println(status == 409 ? "Reading rejected. Assign the device to a machine and check UTC time."
                                : "Reading discarded. Check backend health, clock and network settings.");
  }
}
