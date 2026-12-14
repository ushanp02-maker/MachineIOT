#pragma once

#include <Arduino.h>
#include <Preferences.h>

constexpr char FIRMWARE_VERSION[] = "monitoring-0.3";

struct DeviceConfig {
  String ssid;
  String password;
  String origin;
  String deviceId;
  String rootCa;
  String credential;
  uint32_t interval = 5000;
  bool vibration = true;
  bool temperature = false;
  bool microphone = false;
  bool localHttp = false;

  bool valid() const;
  bool sameIdentity(const DeviceConfig &other) const;
};

class ConfigStore {
 public:
  bool begin();
  bool hasSavedConfig();
  bool load(DeviceConfig &config);
  bool save(const DeviceConfig &config);
  bool factoryReset();

 private:
  Preferences nvs;
};

String randomHex(size_t bytes);
String stationHardwareId();
int backendPost(const DeviceConfig &config, const char *path, const String &body,
                bool authenticated, String *reply = nullptr);
int backendHealth(const DeviceConfig &config);
