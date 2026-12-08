#pragma once

#include "DeviceConfig.h"
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <WiFi.h>

struct SensorStatus {
  const char *vibration = "Not sampled";
  const char *temperature = "Not sampled";
  const char *microphone = "Not sampled";
};

class Provisioning {
 public:
  Provisioning();
  bool start();
  void poll();
  bool running() const { return open; }
  void button();
  void setSaved(bool value) { saved = value; }

  DeviceConfig config;
  ConfigStore storage;
  String hardwareId;
  SensorStatus sensors;
  bool credentialRejected = false;

 private:
  static const IPAddress address;
  WiFiServer server;
  DNSServer dns;
  String token;
  DeviceConfig trial;
  DeviceConfig paired;
  uint32_t startedAt = 0;
  uint32_t rebootAt = 0;
  uint32_t trialAt = 0;
  uint32_t pressedAt = 0;
  uint32_t changedAt = 0;
  uint32_t resetUntil = 0;
  bool rawPressed = false;
  bool pressed = false;
  bool open = false;
  bool saved = false;
  bool tryingWifi = false;
  bool scanRequested = false;

  void stop();
  void serve(WiFiClient &client);
  void status(JsonDocument &reply);
  void action(const String &path, const JsonDocument &input, JsonDocument &reply);
  DeviceConfig candidate(const JsonDocument &input) const;
  bool trialConnected(const DeviceConfig &candidate) const;
  void armReset();
};
