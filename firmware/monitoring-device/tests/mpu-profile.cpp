#include "../MpuProfile.h"
#include <cassert>
#include <cmath>
#include <cstring>

int main() {
  assert(std::strcmp(mpu::model(0x68), "MPU6050") == 0);
  assert(std::strcmp(mpu::model(0x70), "MPU6500") == 0);
  assert(mpu::model(0x69) == nullptr && mpu::model(0xff) == nullptr);
  assert(mpu::sampleDivider == 3 && mpu::sampleHz == 250);
  assert(std::fabs(16384 * mpu::accelerationScale - 9.80665) < 0.00001);
}
