#pragma once
#include <stdint.h>

namespace mpu {
constexpr uint8_t MP6050 = 0x68;
constexpr uint8_t MP6500 = 0x70;
constexpr uint16_t sampleHz = 250;
constexpr uint8_t sampleDivider = 1000 / sampleHz - 1;
constexpr float accelerationScale = 9.80665f / 16384.0f;

constexpr const char *model(uint8_t identity) {
  return identity == MP6050 ? "MPU6050" : identity == MP6500 ? "MPU6500" : nullptr;
}
}
