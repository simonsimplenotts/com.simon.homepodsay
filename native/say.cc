// say <voiceDir> <espeakDataParent> <out.wav> <threads> <sentence> [sentence...]
// Turns sentences into one WAV with a Piper voice, one sentence at a time so memory stays low, then exits so all of it goes back to the system.
// Copyright (C) 2026 Simon Salvin. Licensed under the GNU General Public License, version 3 or later.
// Voice dir: voice.cfg ("piper rate espeakVoice noise length noiseW"), ids.txt ("codepoint id"), model.onnx (graph already optimised, see bake.cjs).
#include <onnxruntime_cxx_api.h>
#include <sys/resource.h>
#include <unistd.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <string>
#include <vector>
extern "C" { int espeak_Initialize(int, int, const char *, int); int espeak_SetVoiceByName(const char *); const char *espeak_TextToPhonemes(const void **, int, int); }

using Clock = std::chrono::steady_clock;

static std::vector<uint32_t> codepoints(const std::string &s) {
  std::vector<uint32_t> out;
  for (size_t i = 0; i < s.size();) {
    unsigned char c = s[i];
    int n = c < 0x80 ? 1 : c < 0xE0 ? 2 : c < 0xF0 ? 3 : 4;
    uint32_t v = n == 1 ? c : c & (0xFF >> (n + 1));
    for (int k = 1; k < n && i + k < s.size(); k++) v = v << 6 | (s[i + k] & 0x3F);
    out.push_back(v);
    i += n;
  }
  return out;
}

// eSpeak drops punctuation, but the voice needs it for its pauses, so each clause is converted on its own and the mark put back.
static std::string phonemes(const std::string &text) {
  std::string out, clause;
  auto flush = [&](char mark) {
    size_t start = clause.find_first_not_of(' ');
    if (start != std::string::npos) {
      std::string t = clause.substr(start);
      const void *p = t.c_str();
      if (!out.empty()) out += ' ';
      bool first = true;
      while (p) {
        const char *r = espeak_TextToPhonemes(&p, 1, 2);
        if (r && *r) { if (!first) out += ' '; out += r; first = false; }
      }
      out += mark;
    }
    clause.clear();
  };
  for (size_t i = 0; i < text.size(); i++) {
    char c = text[i];
    bool inNumber = i && i + 1 < text.size() && isdigit((unsigned char)text[i - 1]) && isdigit((unsigned char)text[i + 1]);
    if (strchr(".,;:!?", c) && !inNumber) flush(c); else clause += c;
  }
  flush('.');
  return out;
}

int main(int argc, char **argv) try {
  if (argc < 6) { fprintf(stderr, "usage: say <voiceDir> <espeakDataParent> <out.wav> <threads> <sentence>...\n"); return 2; }
  auto t0 = Clock::now();
  auto ms = [&] { return (int)std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - t0).count(); };
  std::string dir = argv[1], kind, lang;
  int rate = 0; float noise = 0, length = 1, noiseW = 0;
  std::ifstream(dir + "/voice.cfg") >> kind >> rate >> lang >> noise >> length >> noiseW;
  if (kind != "piper" || rate < 8000) { fprintf(stderr, "bad voice.cfg\n"); return 3; }
  if (espeak_Initialize(2, 0, argv[2], 0) < 0 || espeak_SetVoiceByName(lang.c_str())) { fprintf(stderr, "espeak init failed\n"); return 3; }
  std::map<uint32_t, int64_t> ids;
  { std::ifstream f(dir + "/ids.txt"); uint32_t k; int64_t v; while (f >> k >> v) ids[k] = v; }

  Ort::Env env(ORT_LOGGING_LEVEL_ERROR);
  Ort::SessionOptions so;
  so.SetIntraOpNumThreads(atoi(argv[4])); so.DisableCpuMemArena(); so.DisableMemPattern();
  // ONNX Runtime plans buffer reuse in O(n^2), which was about 80% of load time. Parallel mode with 2 threads skips that step.
  so.SetExecutionMode(ORT_PARALLEL); so.SetInterOpNumThreads(2);
  so.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
  Ort::Session session(env, (dir + "/model.onnx").c_str(), so);
  int loaded = ms();
  auto cpu = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
  Ort::AllocatorWithDefaultOptions alloc;
  auto outName = session.GetOutputNameAllocated(0, alloc);
  const char *outNames[] = {outName.get()}, *inNames[] = {"input", "input_lengths", "scales"};

  std::vector<float> pcm;
  for (int a = 5; a < argc; a++) {
    std::vector<int64_t> in = {ids['^'], 0};
    size_t empty = in.size();
    for (uint32_t u : codepoints(phonemes(argv[a]))) { auto it = ids.find(u); if (it != ids.end()) { in.push_back(it->second); in.push_back(0); } }
    if (in.size() == empty) continue;
    in.push_back(ids['$']);
    int64_t shape[] = {1, (int64_t)in.size()}, one[] = {1}, three[] = {3}, len = in.size();
    float scales[] = {noise, length, noiseW};
    std::vector<Ort::Value> x;
    x.push_back(Ort::Value::CreateTensor(cpu, in.data(), in.size(), shape, 2));
    x.push_back(Ort::Value::CreateTensor(cpu, &len, 1, one, 1));
    x.push_back(Ort::Value::CreateTensor(cpu, scales, 3, three, 1));
    auto r = session.Run({}, inNames, x.data(), x.size(), outNames, 1);
    const float *p = r[0].GetTensorData<float>();
    if (!pcm.empty()) pcm.insert(pcm.end(), rate / 5, 0.f); // a breath between sentences
    pcm.insert(pcm.end(), p, p + r[0].GetTensorTypeAndShapeInfo().GetElementCount());
  }
  if (pcm.empty()) { fprintf(stderr, "nothing to say\n"); return 5; }

  float peak = 1; for (float f : pcm) peak = std::max(peak, std::abs(f));
  std::vector<int16_t> w; w.reserve(pcm.size());
  for (float f : pcm) w.push_back((int16_t)(f / peak * 32767));
  uint32_t bytes = w.size() * 2, h[11] = {0x46464952, 36 + bytes, 0x45564157, 0x20746d66, 16, 0x00010001, (uint32_t)rate, (uint32_t)rate * 2, 0x00100002, 0x61746164, bytes};
  FILE *f = fopen(argv[3], "wb"); if (!f) { perror("open"); return 4; }
  bool ok = fwrite(h, 4, 11, f) == 11 && fwrite(w.data(), 2, w.size(), f) == w.size();
  if (fclose(f) || !ok) { fprintf(stderr, "could not write the sound file\n"); return 4; }
  rusage u; getrusage(RUSAGE_SELF, &u);
  printf("{\"loadMs\":%d,\"totalMs\":%d,\"audioS\":%.2f,\"maxRssMB\":%ld}\n", loaded, ms(), pcm.size() / (float)rate, u.ru_maxrss / 1024);
  fflush(stdout); _exit(0); // skips tearing down ONNX Runtime
} catch (const std::exception &e) { fprintf(stderr, "%s\n", e.what()); return 1; }
