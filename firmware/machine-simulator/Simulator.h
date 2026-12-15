#pragma once

#include <stdint.h>
#include <string.h>

namespace simulator {
constexpr uint8_t HEAT_LIMIT = 25;
constexpr uint32_t HEAT_MAX_MS = 15000;
constexpr uint32_t HEAT_COOLDOWN_MS = 10000;
constexpr uint32_t WATCHDOG_MS = 3000;
constexpr uint32_t RAMP_MS = 25;

constexpr uint8_t duty(uint8_t percentage) {
  return (static_cast<uint16_t>(percentage) * 255 + 50) / 100;
}

// The hardware adapter owns PWM and replies. This controller has no heap or timers.
template<class Hardware>
class Controller {
 public:
  explicit Controller(Hardware &hardware) : io(hardware) {}

  void begin(uint32_t now) {
    lastValid = lastRamp = now;
    io.outputs(0, 0, 0);
  }

  void tick(uint32_t now, bool thermalSafe) {
    if (!thermalSafe && armed) stop(now, "EVENT:THERMAL");
    if (armed && now - lastValid >= WATCHDOG_MS) stop(now, "EVENT:WATCHDOG");
    if (heat && now - heatSince >= HEAT_MAX_MS) {
      turnHeatOff(now);
      heatLocked = true;
      apply();
      io.line("EVENT:HEAT_TIMEOUT");
    }
    if (cooling && now - heatOffAt >= HEAT_COOLDOWN_MS) cooling = false;
    if (now - lastRamp >= RAMP_MS) {
      lastRamp = now;
      for (uint8_t i = 0; i < 2; ++i) {
        if (actual[i] < target[i]) {
          actual[i] = target[i] - actual[i] > 2 ? actual[i] + 2 : target[i];
        }
      }
      apply();
    }
  }

  void receive(char byte, uint32_t now, bool thermalSafe) {
    if (byte == '\n') {
      if (bad) io.line("ERROR:INVALID_COMMAND");
      else if (length) {
        if (buffer[length - 1] == '\r') --length;
        buffer[length] = 0;
        command(now, thermalSafe);
      }
      length = 0;
      bad = false;
    } else if (!bad) {
      if ((byte < 32 && byte != '\r') || byte > 126 || length >= sizeof(buffer) - 1) bad = true;
      else buffer[length++] = byte;
    }
  }

 private:
  Hardware &io;
  char buffer[24] = {};
  uint8_t length = 0;
  bool bad = false;
  bool armed = false;
  bool heatLocked = false;
  bool cooling = false;
  uint8_t target[2] = {};
  uint8_t actual[2] = {};
  uint8_t heat = 0;
  uint32_t generation = 0;
  uint32_t lastValid = 0, lastRamp = 0, heatSince = 0, heatOffAt = 0;

  static bool decimal(const char *text, uint32_t limit, uint32_t &value) {
    if (!*text) return false;
    value = 0;
    while (*text) {
      if (*text < '0' || *text > '9') return false;
      uint8_t digit = *text++ - '0';
      if (value > limit / 10 || (value == limit / 10 && digit > limit % 10)) return false;
      value = value * 10 + digit;
    }
    return true;
  }

  void apply() { io.outputs(duty(actual[0]), duty(actual[1]), duty(heat)); }

  void turnHeatOff(uint32_t now) {
    if (heat) {
      heat = 0;
      cooling = true;
      heatOffAt = now;
    }
  }

  void stop(uint32_t now, const char *message) {
    armed = false;
    ++generation;
    target[0] = target[1] = actual[0] = actual[1] = 0;
    turnHeatOff(now);
    apply();
    io.line(message);
  }

  void command(uint32_t now, bool thermalSafe) {
    if (strcmp(buffer, "STOP") == 0) {
      stop(now, "OK:STOP");
      return;
    }
    if (strcmp(buffer, "STATUS") == 0) {
      io.status(target[0], target[1], heat, armed, generation, heatLocked || cooling);
      return;
    }
    if (strcmp(buffer, "PING") == 0) {
      lastValid = now;
      io.line("PONG");
      return;
    }
    uint32_t value;
    if (strncmp(buffer, "ARM:", 4) == 0) {
      if (armed || !thermalSafe || generation == 0 ||
          !decimal(buffer + 4, UINT32_MAX, value) || value != generation) {
        io.line("ERROR:ARM_REJECTED");
        return;
      }
      armed = true;
      lastValid = now;
      io.line("OK:ARM");
      return;
    }
    const bool first = strncmp(buffer, "M1:", 3) == 0;
    const bool second = strncmp(buffer, "M2:", 3) == 0;
    const bool heating = strncmp(buffer, "HEAT:", 5) == 0;
    if (!first && !second && !heating) {
      io.line("ERROR:INVALID_COMMAND");
      return;
    }
    if (!decimal(buffer + (heating ? 5 : 3), 100, value)) {
      io.line("ERROR:INVALID_VALUE");
      return;
    }
    if (!armed || !thermalSafe) {
      io.line("ERROR:DISARMED");
      return;
    }
    lastValid = now;
    if (heating) {
      if (!value) {
        turnHeatOff(now);
        heatLocked = false;
      } else if (!heatLocked && !cooling) {
        if (!heat) heatSince = now;
        heat = value > HEAT_LIMIT ? HEAT_LIMIT : value;
      }
      apply();
      io.setting("HEAT", heat);
    } else {
      uint8_t index = first ? 0 : 1;
      target[index] = value;
      if (actual[index] > value) actual[index] = value;
      apply();
      io.setting(first ? "M1" : "M2", target[index]);
    }
  }
};
}
