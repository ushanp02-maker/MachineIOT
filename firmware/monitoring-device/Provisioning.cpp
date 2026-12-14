#include "Provisioning.h"
#include "SetupPage.h"
#include <esp_system.h>
#include <time.h>

namespace {
constexpr uint8_t setupPin = 13;
constexpr uint32_t portalDuration = 10 * 60 * 1000;
constexpr uint32_t wifiTimeout = 20000;
constexpr size_t maxBody = 6400;
constexpr size_t maxHeaders = 4096;

bool expired(uint32_t deadline) { return static_cast<int32_t>(millis() - deadline) >= 0; }

bool readLine(WiFiClient &client, String &line, size_t &remaining, uint32_t until) {
  line = "";
  while (remaining && client.connected() && !expired(until)) {
    const int byte = client.read();
    if (byte < 0) { delay(1); continue; }
    --remaining;
    if (byte == '\n') return true;
    if (byte != '\r') line += static_cast<char>(byte);
  }
  return false;
}

void respond(WiFiClient &client, const char *status, const char *type, const String &body) {
  client.printf("HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %u\r\n", status, type, body.length());
  client.print("Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
               "Referrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n"
               "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'\r\n\r\n");
  client.print(body);
}

bool number(const String &text, size_t maximum, size_t &result) {
  if (!text.length() || text.length() > 5) return false;
  result = 0;
  for (unsigned i = 0; i < text.length(); ++i) {
    if (!isDigit(text[i])) return false;
    result = result * 10 + (text[i] - '0');
  }
  return result <= maximum;
}

void message(JsonDocument &reply, bool ok, const char *text) {
  reply["ok"] = ok;
  reply["message"] = text;
}
}

const IPAddress Provisioning::address(192, 168, 4, 1);

Provisioning::Provisioning() : server(address, 80, 2) {}

bool Provisioning::start() {
  if (open) return true;
  if (usbActive) return false;
  if (hardwareId.length() < 4) return false;
  const String name = "MachineIOT-" + hardwareId.substring(6);
  WiFi.mode(WIFI_AP_STA);
  const String accessPassword = randomHex(8);
  token = randomHex(16);  // Separate, per-session CSRF proof.
  if (accessPassword.length() != 16 || token.length() != 32) return false;
  WiFi.setAutoReconnect(false);
  if (!WiFi.softAPConfig(address, address, IPAddress(255, 255, 255, 0)) ||
      !WiFi.softAP(name.c_str(), accessPassword.c_str(), 1, false, 2)) {
    Serial.println("Setup hotspot failed to start. Check power and retry with the setup button.");
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    return false;
  }
  dns.start(53, "*", address);
  server.begin();
  trial = config;
  startedAt = millis();
  open = true;
  Serial.printf("Setup hotspot %s at http://192.168.4.1 (10 minutes).\n", name.c_str());
  Serial.printf("One-time hotspot password for this session: %s\n", accessPassword.c_str());
  return true;
}

void Provisioning::stop() {
  server.stop();
  dns.stop();
  WiFi.scanDelete();
  WiFi.softAPdisconnect(true);
  token = "";
  trial = DeviceConfig();
  paired = DeviceConfig();
  open = false;
}

void Provisioning::armReset() {
  resetUntil = millis() + 60000;
  Serial.println("Factory reset armed. Release, then hold GPIO 13 for five seconds within 60 seconds to confirm.");
}

void Provisioning::button() {
  const uint32_t now = millis();
  const bool down = digitalRead(setupPin) == LOW;
  if (down != rawPressed) {
    rawPressed = down;
    changedAt = now;
  }
  if (down == pressed || now - changedAt < 35) return;
  pressed = down;
  if (down) {
    pressedAt = now;
    Serial.println("Setup button held. Release after 5 seconds for setup or 15 seconds to arm reset.");
    return;
  }
  const uint32_t duration = now - pressedAt;
  if (duration < 5000) return;
  if (resetUntil && !expired(resetUntil)) {
    resetUntil = 0;
    if (!storage.factoryReset()) {
      Serial.println("Factory reset failed. Stored settings were not intentionally replaced.");
      return;
    }
    Serial.println("Stored configuration erased. Restarting.");
    rebootAt = now + 400;
  } else if (duration >= 15000) {
    armReset();
  } else {
    start();
  }
}

void Provisioning::poll() {
  if (rebootAt && expired(rebootAt)) {
    if (open) stop();
    ESP.restart();
  }
  pollUsb();
  if (!running() || rebootAt) return;
  if (usbActive && (millis() - usbSeen >= 45000 || millis() - startedAt >= portalDuration)) {
    endUsb();
    return;
  }
  if (open && millis() - startedAt >= portalDuration) {
    Serial.println("Setup session expired. Restarting with saved configuration.");
    stop();
    // A previously unconfigured unit stays offline until the setup button is used.
    if (saved) ESP.restart();
    WiFi.mode(WIFI_OFF);
    return;
  }
  if (tryingWifi && WiFi.status() == WL_CONNECTED && WiFi.SSID() == trial.ssid) {
    tryingWifi = false;
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    Serial.print("Trial Wi-Fi connected. Station IP: ");
    Serial.println(WiFi.localIP());
  } else if (tryingWifi && millis() - trialAt >= wifiTimeout) {
    tryingWifi = false;
    wifiFailed = true;
    WiFi.disconnect(false, false);
    Serial.println("Trial Wi-Fi timed out. Check SSID, password and 2.4 GHz coverage.");
  }
  if (!open) return;
  dns.processNextRequest();
  WiFiClient client = server.available();
  if (client) {
    if (client.localIP() == address) serve(client);
    client.stop();
  }
}

DeviceConfig Provisioning::candidate(const JsonDocument &input) const {
  DeviceConfig next;
  next.ssid = input["ssid"].as<String>();
  next.password = input["password"].as<String>();
  if (input["openNetwork"] == true) next.password = "";
  else if (!next.password.length() && saved && next.ssid == config.ssid) next.password = config.password;
  next.origin = input["origin"].as<String>();
  next.origin.trim();
  if (next.origin.endsWith("/")) next.origin.remove(next.origin.length() - 1);
  next.deviceId = input["deviceId"].as<String>();
  next.deviceId.trim();
  next.deviceId.toLowerCase();
  next.rootCa = input["rootCa"].as<String>();
  next.rootCa.trim();
  next.localHttp = input["localHttp"] == true;
  if (!next.rootCa.length() && next.origin == config.origin) next.rootCa = config.rootCa;
  size_t interval = 0;
  number(input["interval"].as<String>(), 60000, interval);
  next.interval = interval;
  next.vibration = input["vibration"] == true;
  next.temperature = input["temperature"] == true;
  next.microphone = input["microphone"] == true;
  if (saved && !credentialRejected && next.sameIdentity(config)) next.credential = config.credential;
  if (paired.credential.length() && next.sameIdentity(paired)) next.credential = paired.credential;
  return next;
}

bool Provisioning::trialConnected(const DeviceConfig &next) const {
  return !tryingWifi && WiFi.status() == WL_CONNECTED && WiFi.SSID() == next.ssid &&
      trial.ssid == next.ssid && trial.password == next.password;
}

void Provisioning::status(JsonDocument &reply) {
  reply["configured"] = saved;
  reply["hardware"] = hardwareId;
  reply["firmware"] = FIRMWARE_VERSION;
  reply["configuration"] = saved ? "Saved configuration available" : "Setup required";
  reply["wifi"] = tryingWifi ? "Connecting…" : (WiFi.status() == WL_CONNECTED ? "Connected" : "Disconnected");
  reply["wifiState"] = tryingWifi ? "testing" : (WiFi.status() == WL_CONNECTED ? "connected" : wifiFailed ? "failed" : "disconnected");
  reply["pairing"] = paired.credential.length() ? "Paired. Save to apply." : credentialRejected ? "Credential rejected"
      : config.credential.length() ? "Credential stored" : "Pairing required";
  reply["mpu"] = config.vibration ? sensors.vibration : "Disabled";
  reply["probe"] = config.temperature ? sensors.temperature : "Disabled";
  reply["mic"] = config.microphone ? sensors.microphone : "Disabled";
  reply["ssid"] = config.ssid;
  reply["origin"] = config.origin;
  reply["deviceId"] = config.deviceId;
  reply["localHttp"] = config.localHttp;
  reply["interval"] = config.interval;
  reply["vibration"] = config.vibration;
  reply["temperature"] = config.temperature;
  reply["microphone"] = config.microphone;
}

void Provisioning::action(const String &path, const JsonDocument &input, JsonDocument &reply) {
  if (path == "/restart") {
    rebootAt = millis() + 750;
    return message(reply, true, "Restarting with the saved configuration.");
  }
  if (path == "/reset") {
    armReset();
    return message(reply, true, "Factory reset armed. Hold the physical setup button for five seconds and release within 60 seconds.");
  }
  if (path == "/clear") {
    paired = DeviceConfig();
    if (saved) {
      DeviceConfig cleared = config;
      cleared.credential = "";
      if (!storage.save(cleared)) return message(reply, false, "Could not update storage. The saved credential was preserved.");
      config = cleared;
    }
    credentialRejected = false;
    return message(reply, true, "Local pairing credential cleared. Revoke it in MachineIOT if the old credential must stop working.");
  }
  if (path == "/scan") {
    if (tryingWifi) return message(reply, false, "Wait for the current Wi-Fi test to finish.");
    if (scanRequested && WiFi.scanComplete() == WIFI_SCAN_RUNNING) return message(reply, true, "Scanning.");
    WiFi.scanDelete();
    scanRequested = true;
    WiFi.scanNetworks(true, true);
    return message(reply, true, "Scanning.");
  }

  DeviceConfig next = candidate(input);
  if (path == "/wifi") {
    if (scanRequested && WiFi.scanComplete() == WIFI_SCAN_RUNNING) return message(reply, false, "Wait for the scan to finish.");
    const bool openNetwork = input["openNetwork"] == true;
    const bool savedPassword = saved && next.ssid == config.ssid && !config.password.length();
    if (!next.ssid.length() || next.ssid.length() > 32 ||
        (next.password.length() ? next.password.length() < 8 || next.password.length() > 63 : !openNetwork && !savedPassword)) {
      return message(reply, false, "Enter a valid SSID and password, or explicitly select an open network.");
    }
    if (trialConnected(next)) {
      if (time(nullptr) < 1700000000) configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      return message(reply, true, "Wi-Fi is already connected using these settings.");
    }
    WiFi.disconnect(false, false);
    trial = next;
    trial.credential = "";
    trialAt = millis();
    tryingWifi = true;
    wifiFailed = false;
    WiFi.begin(trial.ssid.c_str(), trial.password.length() ? trial.password.c_str() : nullptr);
    return message(reply, true, "Testing Wi-Fi. Watch the Wi-Fi status above. The saved settings have not changed.");
  }
  if (path != "/backend" && path != "/pair" && path != "/save") {
    return message(reply, false, "Unknown setup action.");
  }
  if (!next.valid()) return message(reply, false, "Check the UUID, interval, and HTTPS CA or private HTTP origin.");
  if (!trialConnected(next)) return message(reply, false, "Test these Wi-Fi settings and wait for Connected before continuing.");
  if (next.origin.startsWith("https://") && time(nullptr) < 1700000000) {
    return message(reply, false, "Waiting for UTC time to validate HTTPS. Check NTP access and retry.");
  }
  if (path == "/pair") {
    const String code = input["code"].as<String>();
    if (code.length() < 8 || code.length() > 100) return message(reply, false, "Enter a fresh pairing code from MachineIOT.");
    JsonDocument claim;
    claim["deviceId"] = next.deviceId;
    claim["hardwareId"] = hardwareId;
    claim["code"] = code;
    String body, response;
    serializeJson(claim, body);
    const int result = backendPost(next, "/api/iot/claim", body, false, &response);
    Serial.printf("Pairing HTTP status: %d\n", result);
    if (result == 404 || result == 401) return message(reply, false, "Pairing rejected. Check the UUID, device status and code expiry.");
    if (result == 409) return message(reply, false, "Hardware identifier already registered or differs. Use the existing device or request an authorized transfer.");
    if (result == 403) return message(reply, false, "Hardware or device is disabled. Contact the administrator.");
    JsonDocument issued;
    if (result != 200 || deserializeJson(issued, response) || issued["deviceId"].as<String>() != next.deviceId) {
      return message(reply, false, "Pairing failed. Check the backend connection and generate a new code if it was consumed.");
    }
    next.credential = issued["credential"].as<String>();
    if (next.credential.length() < 20 || next.credential.length() > 112) return message(reply, false, "Invalid pairing response.");
    paired = next;
    paired.password = "";
    return message(reply, true, "Pairing succeeded. Save and restart to activate the new settings.");
  }
  const int health = backendHealth(next);
  Serial.printf("Backend health status: %d\n", health);
  if (health != 200) return message(reply, false, "Backend health check failed. Check the address, LAN firewall, hotspot isolation, or HTTPS CA.");
  if (path == "/backend") return message(reply, true, "The MachineIOT backend is reachable and healthy.");
  if (!next.credential.length()) return message(reply, false, "Pair this UUID and backend before saving.");
  if (!storage.save(next)) return message(reply, false, "Storage failed. Keep this page open and retry saving.");
  config = next;
  saved = true;
  rebootAt = millis() + 750;
  return message(reply, true, "Settings saved. Device is restarting.");
}

void Provisioning::networks(JsonDocument &reply) {
  const int count = WiFi.scanComplete();
  reply["pending"] = count == WIFI_SCAN_RUNNING;
  auto networks = reply["networks"].to<JsonArray>();
  for (int i = 0; i < count && i < 30; i++) {
    if (WiFi.SSID(i).length()) networks.add(WiFi.SSID(i));
  }
  reply["message"] = count > 0 ? "Scan complete. Choose a network or type its SSID."
      : count == WIFI_SCAN_RUNNING ? "Still scanning…" : "No networks found. Enter the SSID manually and check 2.4 GHz coverage.";
}

void Provisioning::serve(WiFiClient &client) {
  client.setTimeout(1000);
  size_t headerBudget = maxHeaders, length = 0;
  const uint32_t until = millis() + 2200;
  String line, path, method, sentToken, type, host;
  if (!readLine(client, line, headerBudget, until)) return;
  int first = line.indexOf(' '), last = line.lastIndexOf(' ');
  if (first < 0 || last <= first) return;
  method = line.substring(0, first);
  path = line.substring(first + 1, last);
  bool contentLength = false;
  while (true) {
    if (!readLine(client, line, headerBudget, until)) return;
    if (!line.length()) break;
    int separator = line.indexOf(':');
    if (separator <= 0) return;
    String name = line.substring(0, separator);
    name.toLowerCase();
    String value = line.substring(separator + 1);
    value.trim();
    if (name == "content-length") {
      if (contentLength || !number(value, maxBody, length)) {
        return respond(client, "413 Payload Too Large", "text/plain", "Invalid request size.");
      }
      contentLength = true;
    } else if (name == "host") host = value;
    else if (name == "x-setup-token") sentToken = value;
    else if (name == "content-type") type = value;
    else if (name == "transfer-encoding") return;
  }
  if (host != "192.168.4.1" && host != "192.168.4.1:80") {
    if (method == "GET") {
      client.print("HTTP/1.1 302 Found\r\nLocation: http://192.168.4.1/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    return;
  }
  JsonDocument reply;
  if (method == "GET") {
    if (path == "/") {
      String page(FPSTR(SETUP_PAGE));
      page.replace("%%TOKEN%%", token);
      return respond(client, "200 OK", "text/html; charset=UTF-8", page);
    }
    if (path == "/status") status(reply);
    else if (path == "/networks") networks(reply);
    else {
      client.print("HTTP/1.1 302 Found\r\nLocation: http://192.168.4.1/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
  } else if (method == "POST") {
    if (sentToken != token) return respond(client, "403 Forbidden", "application/json", "{\"ok\":false,\"message\":\"Reload the setup page.\"}");
    if (!contentLength || !length || type != "application/json") return;
    String body;
    if (!body.reserve(length)) return;
    while (body.length() < length && client.connected() && !expired(until)) {
      const int byte = client.read();
      if (byte < 0) delay(1);
      else body += static_cast<char>(byte);
    }
    JsonDocument input;
    if (body.length() != length || deserializeJson(input, body, DeserializationOption::NestingLimit(3)) || !input.is<JsonObject>()) return;
    action(path, input, reply);
  } else return;
  String response;
  serializeJson(reply, response);
  respond(client, "200 OK", "application/json; charset=UTF-8", response);
}
