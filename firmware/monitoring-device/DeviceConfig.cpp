#include "DeviceConfig.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <memory>

namespace {
class BoundedReply : public Stream {
 public:
  String text;
  size_t write(uint8_t byte) override { return write(&byte, 1); }
  size_t write(const uint8_t *bytes, size_t count) override {
    return text.length() + count <= 512 && text.concat(reinterpret_cast<const char *>(bytes), count) ? count : 0;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
};

bool uuid(const String &id) {
  if (id.length() != 36) return false;
  for (unsigned i = 0; i < 36; ++i) {
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (id[i] != '-') return false;
    } else if (!isxdigit(static_cast<unsigned char>(id[i]))) return false;
  }
  return true;
}

bool originValid(const DeviceConfig &config) {
  const bool https = config.origin.startsWith("https://");
  if (!https && !(config.localHttp && config.origin.startsWith("http://"))) return false;
  String authority = config.origin.substring(https ? 8 : 7);
  int colon = authority.indexOf(':');
  if (colon >= 0) {
    String port = authority.substring(colon + 1);
    if (!port.length() || port.length() > 5) return false;
    for (unsigned i = 0; i < port.length(); ++i) if (!isDigit(port[i])) return false;
    if (port.toInt() < 1 || port.toInt() > 65535) return false;
    authority = authority.substring(0, colon);
  }
  if (!authority.length() || authority.length() > 253) return false;
  for (unsigned i = 0; i < authority.length(); ++i) {
    if (!isAlphaNumeric(authority[i]) && authority[i] != '-' && authority[i] != '.') return false;
  }
  String hostname = authority;
  hostname.toLowerCase();
  IPAddress ip;
  const bool isAddress = ip.fromString(authority.c_str());
  if (hostname == "localhost" || hostname.endsWith(".localhost") || (isAddress && ip[0] == 127)) return false;
  if (https) return config.rootCa.startsWith("-----BEGIN CERTIFICATE-----") &&
      config.rootCa.endsWith("-----END CERTIFICATE-----");
  return isAddress && ip.toString() == authority &&
      (ip[0] == 10 || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31) || (ip[0] == 192 && ip[1] == 168));
}

int request(const DeviceConfig &config, const char *path, const String *body, bool auth, String *reply) {
  if (WiFi.status() != WL_CONNECTED || !config.valid()) return -1;
  WiFiClient plain;
  WiFiClientSecure tls;
  HTTPClient http;
  bool started;
  if (config.origin.startsWith("https://")) {
    tls.setCACert(config.rootCa.c_str());
    tls.setHandshakeTimeout(5);
    started = http.begin(tls, config.origin + path);
  } else {
    started = http.begin(plain, config.origin + path);
  }
  if (!started) return -1;
  http.setConnectTimeout(3000);
  http.setTimeout(3000);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  if (body) http.addHeader("Content-Type", "application/json");
  if (auth) http.addHeader("Authorization", "Bearer " + config.credential);
  const int status = body ? http.POST(*body) : http.GET();
  if (reply && status >= 200 && status < 300) {
    // Both endpoints return a small JSON object. Reject unknown or oversized bodies.
    const int size = http.getSize();
    BoundedReply buffer;
    if (size > 512 || http.writeToStream(&buffer) <= 0) return -2;
    *reply = buffer.text;
  }
  http.end();
  return status;
}
}

bool DeviceConfig::valid() const {
  return ssid.length() && ssid.length() <= 32 && (!password.length() ||
      (password.length() >= 8 && password.length() <= 63)) &&
      origin.length() <= 270 && rootCa.length() <= 4096 && uuid(deviceId) &&
      interval >= 1000 && interval <= 60000 && originValid(*this);
}

bool DeviceConfig::sameIdentity(const DeviceConfig &other) const {
  return origin == other.origin && deviceId.equalsIgnoreCase(other.deviceId) &&
      localHttp == other.localHttp && rootCa == other.rootCa;
}

bool ConfigStore::begin() { return nvs.begin("machineiot", false); }

bool ConfigStore::hasSavedConfig() { return nvs.isKey("provisioned") || nvs.isKey("config") || nvs.isKey("device-auth") || nvs.isKey("device-key"); }

bool ConfigStore::load(DeviceConfig &config) {
  const size_t length = nvs.getBytesLength("config");
  if (!length || length > 8192) return false;
  std::unique_ptr<char[]> json(new (std::nothrow) char[length]);
  JsonDocument doc;
  if (!json || nvs.getBytes("config", json.get(), length) != length ||
      deserializeJson(doc, static_cast<const char *>(json.get()), length) || doc["version"].as<int>() != 1) return false;
  config.ssid = doc["ssid"].as<String>();
  config.password = doc["password"].as<String>();
  config.origin = doc["origin"].as<String>();
  config.deviceId = doc["deviceId"].as<String>();
  config.rootCa = doc["rootCa"].as<String>();
  config.credential = doc["credential"].as<String>();
  config.interval = doc["interval"] | 5000;
  config.vibration = doc["vibration"] | true;
  config.temperature = doc["temperature"] | false;
  config.microphone = doc["microphone"] | false;
  config.localHttp = doc["localHttp"] | false;
  return config.valid();
}

bool ConfigStore::save(const DeviceConfig &config) {
  if (!config.valid()) return false;
  JsonDocument doc;
  doc["version"] = 1;
  doc["ssid"] = config.ssid;
  doc["password"] = config.password;
  doc["origin"] = config.origin;
  doc["deviceId"] = config.deviceId;
  doc["rootCa"] = config.rootCa;
  doc["credential"] = config.credential;
  doc["interval"] = config.interval;
  doc["vibration"] = config.vibration;
  doc["temperature"] = config.temperature;
  doc["microphone"] = config.microphone;
  doc["localHttp"] = config.localHttp;
  String json;
  serializeJson(doc, json);
  if (nvs.putBytes("config", json.c_str(), json.length()) != json.length()) return false;
  nvs.putBool("provisioned", true);
  if (nvs.isKey("device-auth")) nvs.remove("device-auth");
  if (nvs.isKey("device-key")) nvs.remove("device-key");
  return true;
}

bool ConfigStore::factoryReset() { return nvs.clear(); }

String randomHex(size_t bytes) {
  constexpr char digits[] = "0123456789ABCDEF";
  String text;
  text.reserve(bytes * 2);
  while (bytes--) {
    const uint8_t value = esp_random();
    text += digits[value >> 4];
    text += digits[value & 15];
  }
  return text;
}

String stationHardwareId() {
  uint8_t mac[6];
  if (esp_read_mac(mac, ESP_MAC_WIFI_STA) != ESP_OK) return "";
  char id[19];
  snprintf(id, sizeof(id), "ESP32-%02X%02X%02X%02X%02X%02X", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  return id;
}

int backendPost(const DeviceConfig &config, const char *path, const String &body, bool authenticated, String *reply) {
  return request(config, path, &body, authenticated, reply);
}

int backendHealth(const DeviceConfig &config) {
  String text;
  const int status = request(config, "/api/health", nullptr, false, &text);
  if (status != 200) return status;
  JsonDocument doc;
  return !deserializeJson(doc, text) && doc["database"] == 1 ? 200 : -2;
}
