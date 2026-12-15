#pragma once

#include <cmath>
#include <stdint.h>

namespace acoustic {
constexpr char profile[] = "inmp441-stereo-24-v1";
constexpr uint16_t sampleRate = 16000;
constexpr uint16_t windowFrames = sampleRate / 4;
constexpr uint16_t spectrumFrames = 512;
constexpr double fullScale = 8388608.0;
constexpr uint8_t activeSlot = 0;  // Channel 1 in the verified RIGHT_LEFT capture (L/R grounded).

inline int32_t signedSample(int32_t word) {
  const uint32_t payload = static_cast<uint32_t>(word) >> 8;
  return static_cast<int32_t>(payload) - ((payload & 0x800000) ? 0x1000000 : 0);
}

struct Window {
  uint16_t count = 0;
  int32_t low = INT32_MAX, high = INT32_MIN;
  int32_t spareLow = INT32_MAX, spareHigh = INT32_MIN;
  double mean = 0, sumSquaredDeviation = 0;

  void add(const int32_t *stereo, float *spectrum) {
    const int32_t sample = signedSample(stereo[activeSlot]);
    const int32_t spare = signedSample(stereo[1 - activeSlot]);
    if (sample < low) low = sample;
    if (sample > high) high = sample;
    if (spare < spareLow) spareLow = spare;
    if (spare > spareHigh) spareHigh = spare;
    constexpr uint16_t start = (windowFrames - spectrumFrames) / 2;
    if (count >= start && count < start + spectrumFrames) spectrum[count - start] = sample / fullScale;
    const double delta = sample - mean;
    mean += delta / ++count;
    sumSquaredDeviation += delta * (sample - mean);
  }

  bool valid() const { return count == windowFrames && low != high; }
  double rms() const { return count ? std::sqrt(sumSquaredDeviation / count) / fullScale : 0; }
  double peak() const { return std::fmax(high - mean, mean - low) / fullScale; }
};
}
