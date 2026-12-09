#include <SoftwareSerial.h>
#include "Simulator.h"

constexpr uint8_t BT_RX = 2, BT_TX = 3;
constexpr uint8_t ENA = 5, ENB = 6;
constexpr uint8_t IN1 = 7, IN2 = 8, IN3 = 9, IN4 = 10;
constexpr uint8_t HEAT_PWM = 11;
constexpr uint8_t THERMAL_INTERLOCK = 4;
constexpr bool USE_THERMAL_INTERLOCK = false;
constexpr long BLUETOOTH_BAUD = 9600;
SoftwareSerial bluetooth(BT_RX, BT_TX);

struct UnoOutputs {
  void outputs(uint8_t motor1, uint8_t motor2, uint8_t heat) {
    analogWrite(ENA, motor1);
    analogWrite(ENB, motor2);
    analogWrite(HEAT_PWM, heat);
  }

  void line(const char *response) {
    bluetooth.println(response);
    if (strcmp(response, "PONG") != 0) Serial.println(response);
  }

  void setting(const char *name, uint8_t percentage) {
    bluetooth.print(F("OK:"));
    bluetooth.print(name);
    bluetooth.print(':');
    bluetooth.println(percentage);
    Serial.print(name);
    Serial.print(F(" setting: "));
    Serial.println(percentage);
  }

  void status(uint8_t first, uint8_t second, uint8_t heat, bool armed,
              uint32_t generation, bool heatBlocked) {
    bluetooth.print(F("STATUS:M1=")); bluetooth.print(first);
    bluetooth.print(F(",M2=")); bluetooth.print(second);
    bluetooth.print(F(",HEAT=")); bluetooth.print(heat);
    bluetooth.print(F(",ARMED=")); bluetooth.print(armed ? 1 : 0);
    bluetooth.print(F(",GEN=")); bluetooth.print(generation);
    bluetooth.print(F(",HEAT_BLOCKED=")); bluetooth.println(heatBlocked ? 1 : 0);
  }
};

UnoOutputs outputs;
simulator::Controller<UnoOutputs> controller(outputs);

void setup() {
  const uint8_t pins[] = {ENA, ENB, HEAT_PWM, IN1, IN2, IN3, IN4};
  for (uint8_t pin : pins) {
    digitalWrite(pin, LOW);
    pinMode(pin, OUTPUT);
  }
  if (USE_THERMAL_INTERLOCK) pinMode(THERMAL_INTERLOCK, INPUT_PULLUP);
  controller.begin(millis());
  digitalWrite(IN1, HIGH);
  digitalWrite(IN3, HIGH);
  Serial.begin(115200);
  bluetooth.begin(BLUETOOTH_BAUD);
  Serial.println(F("MachineIOT simulator ready. Outputs off; STOP then explicit ARM required."));
}

void loop() {
  const bool thermalSafe = !USE_THERMAL_INTERLOCK || digitalRead(THERMAL_INTERLOCK) == LOW;
  controller.tick(millis(), thermalSafe);
  for (uint8_t count = 0; count < 24 && bluetooth.available(); ++count) {
    controller.receive(static_cast<char>(bluetooth.read()), millis(), thermalSafe);
  }
}
