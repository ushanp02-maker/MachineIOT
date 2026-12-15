#include "../AcousticWindow.h"
#include <cassert>
#include <cmath>
#include <cstring>

static int32_t packed(int32_t pcm, uint8_t padding = 0) {
  uint32_t bits = (static_cast<uint32_t>(pcm) << 8) | padding;
  int32_t word;
  std::memcpy(&word, &bits, sizeof(word));
  return word;
}

int main() {
  using namespace acoustic;
  assert(signedSample(packed(-8388608, 255)) == -8388608);
  assert(signedSample(packed(8388607, 12)) == 8388607);
  assert(signedSample(packed(-1, 42)) == -1);
  assert(signedSample(packed(0, 255)) == 0);

  float spectrum[spectrumFrames];
  Window sine, quiet, constant;
  for (int i = 0; i < windowFrames; ++i) {
    const auto wave = static_cast<int32_t>(500000 * std::sin(6.283185307179586 * 500 * i / sampleRate));
    const int32_t tone[] = {packed(30000 + wave), packed(i % 2 ? 8000000 : -8000000)};
    sine.add(tone, spectrum);
    const int32_t lowSignal[] = {packed(6000000 + i % 2), 0};
    float unused[spectrumFrames];
    quiet.add(lowSignal, unused);
    const int32_t paddingNoise[] = {packed(0, i % 256), packed(i % 2 ? 1000000 : -1000000)};
    constant.add(paddingNoise, unused);
  }
  assert(sine.valid() && sine.spareHigh == 8000000 && sine.low == -470000);
  assert(std::abs(sine.rms() - 500000 / (std::sqrt(2.0) * fullScale)) < 1e-6);
  assert(std::abs(sine.peak() - 500000 / fullScale) < 1e-6);
  const uint16_t start = (windowFrames - spectrumFrames) / 2;
  const auto firstWave = static_cast<int32_t>(500000 * std::sin(6.283185307179586 * 500 * start / sampleRate));
  assert(std::abs(spectrum[0] - (30000 + firstWave) / fullScale) < 1e-8);
  assert(quiet.valid() && std::abs(quiet.rms() - .5 / fullScale) < 1e-15);
  assert(!constant.valid() && constant.rms() == 0);
}
