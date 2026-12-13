#include "Provisioning.h"

namespace {
constexpr char prefix[] = "MIOT ";
constexpr size_t maxFrame = 6800;

void replyWith(const String &json) {
  Serial.print(prefix);
  Serial.println(json);
}

void outcome(JsonDocument &reply, bool ok, const char *message) {
  reply["ok"] = ok;
  reply["message"] = message;
}
}

void Provisioning::pollUsb() {
  if (serialFrame.length() && millis() - serialByteAt >= 1500) {
    serialFrame = "";
    serialOverflow = true;
  }
  for (size_t count = 0; count < 512 && Serial.available(); ++count) {
    const char byte = static_cast<char>(Serial.read());
    serialByteAt = millis();
    if (byte == '\n') {
      if (!serialOverflow && serialFrame.startsWith(prefix)) usbFrame();
      else if (serialOverflow) replyWith("{\"ok\":false,\"message\":\"Oversized or incomplete serial frame.\"}");
      serialFrame = "";
      serialOverflow = false;
      if (rebootAt) break;
    } else if (!serialOverflow && byte != '\r') {
      if (serialFrame.length() >= maxFrame || !serialFrame.concat(byte)) serialOverflow = true;
    }
  }
}

void Provisioning::usbFrame() {
  JsonDocument request, reply;
  if (deserializeJson(request, serialFrame.c_str() + sizeof(prefix) - 1, DeserializationOption::NestingLimit(4)) ||
      !request["id"].is<uint32_t>() || !request["command"].is<const char *>()) {
    replyWith("{\"ok\":false,\"message\":\"Invalid serial request.\"}");
    return;
  }
  const uint32_t id = request["id"].as<uint32_t>();
  const String command = request["command"].as<String>();
  reply["id"] = id;
  if (command == "hello") {
    outcome(reply, true, "MachineIOT monitor detected.");
    reply["protocol"] = 1;
    reply["hardware"] = hardwareId;
    reply["firmware"] = FIRMWARE_VERSION;
  } else if (command == "begin") {
    if (usbActive) {
      outcome(reply, false, "A USB session is active. Wait for its timeout or reset the device.");
    } else {
      if (open) stop();
      WiFi.mode(WIFI_STA);
      WiFi.setAutoReconnect(false);
      trial = config;
      tryingWifi = false;
      wifiFailed = false;
      scanRequested = false;
      if (saved && WiFi.status() != WL_CONNECTED) WiFi.begin(config.ssid.c_str(), config.password.c_str());
      usbToken = randomHex(16);
      usbActive = true;
      usbSeen = startedAt = millis();
      lastRequest = id;
      lastReply = "";
      status(reply);
      reply["session"] = usbToken;
      outcome(reply, true, "USB provisioning started.");
    }
  } else if (!usbActive || request["session"].as<String>() != usbToken ||
      millis() - usbSeen >= 45000 || millis() - startedAt >= 600000) {
    outcome(reply, false, "USB session expired. Disconnect and reconnect.");
  } else {
    usbSeen = millis();
    if (id == lastRequest && lastReply.length()) return replyWith(lastReply);
    if (id <= lastRequest) {
      outcome(reply, false, "Stale USB request.");
    } else {
      lastRequest = id;
      if (command == "status") {
        status(reply);
        outcome(reply, true, "Status updated.");
      } else if (command == "networks") {
        networks(reply);
        reply["ok"] = true;
      } else if (command == "end") {
        endUsb();
        outcome(reply, true, "USB provisioning closed.");
      } else if (command == "wifi" || command == "backend" || command == "pair" ||
                 command == "save" || command == "scan" || command == "restart") {
        if ((command == "save" || command == "pair") && saved && !request["input"]["confirm"].as<bool>()) {
          outcome(reply, false, "Confirm existing configuration or credential replacement first.");
        } else {
          JsonDocument input;
          input.set(request["input"]);
          action("/" + command, input, reply);
        }
      } else {
        outcome(reply, false, "Unknown USB command.");
      }
      lastReply = "";
      serializeJson(reply, lastReply);
      return replyWith(lastReply);
    }
  }
  String response;
  serializeJson(reply, response);
  replyWith(response);
}

void Provisioning::endUsb() {
  usbActive = false;
  usbToken = "";
  trial = DeviceConfig();
  paired = DeviceConfig();
  tryingWifi = false;
  WiFi.scanDelete();
  if (saved) rebootAt = millis() + 400;
  else WiFi.mode(WIFI_OFF);
}
