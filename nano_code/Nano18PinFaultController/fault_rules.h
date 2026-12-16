/*
 * ChipCheck fault-profile rules: pure C++11, no Arduino dependency.
 *
 * Implements contract docs/handoff/fault-profile-contract.md sections 2-4.
 * Executable reference: raspberry_code/fault_profile.py (FirmwareModel).
 * The sketch and tests/test_firmware_host.py both use this exact file.
 *
 * Integer widths matter: AVR `int` is 16 bit. Sums and thresholds are
 * int32_t, PRNG and digest are uint32_t, parsed tokens are int64_t (a token
 * has at most 10 digits, which does not fit in 32 bits).
 */
#ifndef CHIPCHECK_FAULT_RULES_H
#define CHIPCHECK_FAULT_RULES_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#if defined(__AVR__)
#include <avr/pgmspace.h>
#define CC_LIT(s) PSTR(s)
#define CC_RD(p) pgm_read_byte(p)
#else
#define CC_LIT(s) (s)
#define CC_RD(p) (*(p))
#endif

namespace cc {

static const uint8_t MAX_FIELDS = 56;
static const uint8_t MAX_PINS = 17;
static const uint8_t MIN_INPUT_PINS = 4;
static const uint8_t DEFAULT_LOW_CODE = 23;
static const uint8_t DEFAULT_HIGH_CODE = 232;
static const uint8_t DEFAULT_OUTPUT = 10;
static const size_t REPLY_MAX = 128;  // longest reply is CAP, ~110 bytes

enum Mode { MODE_DEFAULT = 0, MODE_NONE = 1, MODE_BOX = 2, MODE_MBOX = 3, MODE_LIN = 4 };

enum Err {
  E_FORMAT,
  E_VALUE,
  E_BAD_PIN,
  E_BAD_FLT,
  E_BAD_FLT_PIN,
  E_BAD_FLT_RANGE,
  E_FLT_PIN_CONFLICT
};

enum Action { ACT_REPLY, ACT_SAFE, ACT_CFG, ACT_TEST };

struct Box {  // 52 bytes
  uint8_t k;
  uint8_t pin[MAX_PINS];
  uint8_t lo[MAX_PINS];
  uint8_t hi[MAX_PINS];
};

struct Lin {  // ~40 bytes
  int32_t threshold;
  uint8_t k;
  uint8_t pin[MAX_PINS];
  int8_t w[MAX_PINS];
};

struct FaultConfig {  // committed rule, ~156 bytes
  uint8_t mode;
  Box box[2];  // BOX uses box[0]; MBOX uses both
  Lin lin;
  bool noise;
  uint8_t edge;
  uint8_t pct;
  uint32_t seed;
  uint32_t state;  // xorshift32 state, reset to seed on FLT,NOISE
};

struct Stage {  // staged MBOX clauses, ~106 bytes, never part of the rule
  Box box[2];
  bool has[2];
};

struct PinConfig {
  uint8_t count;
  uint8_t in[MAX_PINS];
  uint8_t out;
};

typedef char (*CapFn)(uint8_t gpio);

struct Engine {
  PinConfig pins;
  FaultConfig fault;
  Stage stage;
  const char* board;  // PROGMEM-capable literal (see CC_RD)
  CapFn capFn;
};

struct LineResult {
  Action action;
  PinConfig cfg;           // ACT_CFG: validated, not yet committed
  uint8_t codes[MAX_PINS]; // ACT_TEST
  int32_t settle;          // ACT_TEST: -1 when the line carried no settle field
  unsigned long long eid;  // ACT_TEST
};

// ---------------------------------------------------------------- output
class Out {
 public:
  Out(char* buf, size_t cap) : b_(buf), cap_(cap), n_(0) {
    if (cap_ > 0) b_[0] = '\0';
  }
  void ch(char c) {
    if (n_ + 1 < cap_) {
      b_[n_++] = c;
      b_[n_] = '\0';
    }
  }
  void lit(const char* s) {
    for (char c = (char)CC_RD(s); c != '\0'; c = (char)CC_RD(++s)) ch(c);
  }
  void u(unsigned long long v) {
    char tmp[21];
    uint8_t i = 0;
    do {
      tmp[i++] = (char)('0' + (uint8_t)(v % 10));
      v /= 10;
    } while (v > 0);
    while (i > 0) ch(tmp[--i]);
  }
  void hex8(uint32_t v) {
    for (int8_t s = 28; s >= 0; s = (int8_t)(s - 4)) {
      uint8_t d = (uint8_t)((v >> s) & 0xF);
      ch((char)(d < 10 ? '0' + d : 'A' + (d - 10)));
    }
  }
  void pinLabel(uint8_t gpio) {
    if (gpio >= 14) {
      ch('A');
      u((uint8_t)(gpio - 14));
    } else {
      ch('D');
      u(gpio);
    }
  }

 private:
  char* b_;
  size_t cap_;
  size_t n_;
};

inline void writeErr(Out& o, Err e) {
  switch (e) {
    case E_FORMAT: o.lit(CC_LIT("ERR,FORMAT")); break;
    case E_VALUE: o.lit(CC_LIT("ERR,VALUE")); break;
    case E_BAD_PIN: o.lit(CC_LIT("ERR,BAD_PIN")); break;
    case E_BAD_FLT: o.lit(CC_LIT("ERR,BAD_FLT")); break;
    case E_BAD_FLT_PIN: o.lit(CC_LIT("ERR,BAD_FLT_PIN")); break;
    case E_BAD_FLT_RANGE: o.lit(CC_LIT("ERR,BAD_FLT_RANGE")); break;
    case E_FLT_PIN_CONFLICT: o.lit(CC_LIT("ERR,FLT_PIN_CONFLICT")); break;
  }
}

// ---------------------------------------------------------------- parsing
// Unsigned token: 1..10 decimal digits, no sign.
inline bool parseUnsigned(const char* t, int64_t& v) {
  if (t == NULL || *t == '\0') return false;
  int64_t acc = 0;
  uint8_t len = 0;
  for (; *t != '\0'; ++t, ++len) {
    if (*t < '0' || *t > '9' || len >= 10) return false;
    acc = acc * 10 + (*t - '0');
  }
  v = acc;
  return true;
}

// Signed token: one optional leading '-' then an unsigned token.
inline bool parseSigned(const char* t, int64_t& v) {
  if (t == NULL) return false;
  bool neg = (*t == '-');
  if (neg) ++t;
  int64_t mag = 0;
  if (!parseUnsigned(t, mag)) return false;
  v = neg ? -mag : mag;
  return true;
}

// Splits on ',' in place and KEEPS empty fields. Stores at most maxFields
// pointers but returns the true field count (so the caller can reject long
// lines). A line of N commas has N+1 fields.
inline uint16_t splitFields(char* line, char* fields[], uint8_t maxFields) {
  uint16_t count = 0;
  char* p = line;
  for (;;) {
    if (count < maxFields) fields[count] = p;
    ++count;
    char* c = p;
    while (*c != '\0' && *c != ',') ++c;
    if (*c == '\0') break;
    *c = '\0';
    p = c + 1;
  }
  return count;
}

inline bool isAllowedGpio(int64_t g) { return (g >= 2 && g <= 13) || (g >= 16 && g <= 21); }

inline bool isInput(const PinConfig& pc, uint8_t gpio) {
  for (uint8_t i = 0; i < pc.count; ++i) {
    if (pc.in[i] == gpio) return true;
  }
  return false;
}

inline bool isUsableFltPin(const PinConfig& pc, int64_t g) {
  return isAllowedGpio(g) && isInput(pc, (uint8_t)g) && g != pc.out;
}

// ---------------------------------------------------------------- engine
inline void clearStage(Engine& e) {
  e.stage.has[0] = false;
  e.stage.has[1] = false;
}

inline void commitDefault(Engine& e, uint8_t mode) {
  e.fault.mode = mode;
  e.fault.noise = false;
  e.fault.edge = 0;
  e.fault.pct = 0;
  e.fault.seed = 0;
  e.fault.state = 0;
  clearStage(e);
}

inline void engineInit(Engine& e, const char* board, CapFn capFn) {
  static const uint8_t defaults[MAX_PINS] = {2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 16, 17, 18, 19, 20, 21};
  memset(&e, 0, sizeof(e));
  e.pins.count = MAX_PINS;
  for (uint8_t i = 0; i < MAX_PINS; ++i) e.pins.in[i] = defaults[i];
  e.pins.out = DEFAULT_OUTPUT;
  e.board = board;
  e.capFn = capFn;
  commitDefault(e, MODE_DEFAULT);
}

// ---------------------------------------------------------------- evaluation
inline uint32_t xorshift32(uint32_t x) {
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  return x;
}

// Code driven on `gpio` in this test, via the CURRENT input order.
inline uint8_t codeFor(const PinConfig& pc, const uint8_t* codes, uint8_t gpio) {
  for (uint8_t i = 0; i < pc.count; ++i) {
    if (pc.in[i] == gpio) return codes[i];
  }
  return 0;  // unreachable: CFG refuses to orphan a rule pin
}

inline int16_t boxMargin(const PinConfig& pc, const Box& b, const uint8_t* codes) {
  int16_t margin = 32767;
  for (uint8_t t = 0; t < b.k; ++t) {
    int16_t c = (int16_t)codeFor(pc, codes, b.pin[t]);
    int16_t lo = (int16_t)(c - (int16_t)b.lo[t]);
    int16_t hi = (int16_t)((int16_t)b.hi[t] - c);
    int16_t m = lo < hi ? lo : hi;
    if (m < margin) margin = m;
  }
  return margin;
}

// True when the rule says the device FAILS for these codes (LED off, "F").
inline bool faultFails(Engine& e, const uint8_t* codes) {
  FaultConfig& f = e.fault;
  switch (f.mode) {
    case MODE_NONE:
      return false;
    case MODE_BOX: {
      int16_t margin = boxMargin(e.pins, f.box[0], codes);
      bool failed = margin >= 0;
      if (f.noise) {
        int16_t mag = margin < 0 ? (int16_t)-margin : margin;
        if (mag <= (int16_t)f.edge) {
          f.state = xorshift32(f.state);
          if ((f.state % 100u) < (uint32_t)f.pct) failed = !failed;
        }
      }
      return failed;
    }
    case MODE_MBOX:
      return boxMargin(e.pins, f.box[0], codes) >= 0 || boxMargin(e.pins, f.box[1], codes) >= 0;
    case MODE_LIN: {
      int32_t s = 0;
      for (uint8_t t = 0; t < f.lin.k; ++t) {
        s += (int32_t)f.lin.w[t] * (int32_t)codeFor(e.pins, codes, f.lin.pin[t]);
      }
      return s >= f.lin.threshold;
    }
    default: {
      for (uint8_t i = 0; i < e.pins.count; ++i) {
        if (codes[i] < DEFAULT_LOW_CODE || codes[i] > DEFAULT_HIGH_CODE) return false;
      }
      return true;
    }
  }
}

// ---------------------------------------------------------------- digest
struct Fnv {
  uint32_t h;
  Fnv() : h(0x811C9DC5UL) {}
  void byte(uint8_t b) {
    h ^= b;
    h *= 0x01000193UL;
  }
  void le32(uint32_t v) {  // explicit little-endian, no memcpy
    byte((uint8_t)(v & 0xFF));
    byte((uint8_t)((v >> 8) & 0xFF));
    byte((uint8_t)((v >> 16) & 0xFF));
    byte((uint8_t)((v >> 24) & 0xFF));
  }
  void box(const Box& b) {
    byte(b.k);
    for (uint8_t t = 0; t < b.k; ++t) {
      byte(b.pin[t]);
      byte(b.lo[t]);
      byte(b.hi[t]);
    }
  }
};

inline uint32_t faultDigest(const FaultConfig& f) {
  Fnv d;
  d.byte(f.mode);
  if (f.mode == MODE_BOX) {
    d.box(f.box[0]);
  } else if (f.mode == MODE_MBOX) {
    d.byte(2);
    d.box(f.box[0]);
    d.box(f.box[1]);
  } else if (f.mode == MODE_LIN) {
    d.le32((uint32_t)f.lin.threshold);  // two's complement
    d.byte(f.lin.k);
    for (uint8_t t = 0; t < f.lin.k; ++t) {
      d.byte(f.lin.pin[t]);
      d.byte((uint8_t)f.lin.w[t]);
    }
  }
  if (f.noise) {
    d.byte(0x4E);
    d.byte(f.edge);
    d.byte(f.pct);
    d.le32(f.seed);
  }
  return d.h;
}

// ---------------------------------------------------------------- FLT
// Parses `k` triples pin,lo,hi starting at toks[0]. Check order: numeric
// tokens (BAD_FLT), then pins (BAD_FLT_PIN), then ranges (BAD_FLT_RANGE).
inline bool parseBox(const Engine& e, char* const* toks, uint8_t k, Box& out, Err& err) {
  int64_t v = 0;
  for (uint8_t i = 0; i < (uint8_t)(3 * k); ++i) {
    if (!parseUnsigned(toks[i], v)) {
      err = E_BAD_FLT;
      return false;
    }
  }
  out.k = k;
  for (uint8_t t = 0; t < k; ++t) {
    parseUnsigned(toks[3 * t], v);
    if (!isUsableFltPin(e.pins, v)) {
      err = E_BAD_FLT_PIN;
      return false;
    }
    for (uint8_t j = 0; j < t; ++j) {
      if (out.pin[j] == (uint8_t)v) {
        err = E_BAD_FLT_PIN;
        return false;
      }
    }
    out.pin[t] = (uint8_t)v;
  }
  for (uint8_t t = 0; t < k; ++t) {
    int64_t lo = 0, hi = 0;
    parseUnsigned(toks[3 * t + 1], lo);
    parseUnsigned(toks[3 * t + 2], hi);
    if (hi > 255 || lo > hi) {
      err = E_BAD_FLT_RANGE;
      return false;
    }
    out.lo[t] = (uint8_t)lo;
    out.hi[t] = (uint8_t)hi;
  }
  return true;
}

inline void handleFlt(Engine& e, char** f, uint8_t n, Out& o) {
  Err err = E_BAD_FLT;
  if (n < 2) goto bad;
  for (uint8_t i = 0; i < n; ++i) {
    if (f[i][0] == '\0') goto bad;
  }
  {
    const char* sub = f[1];
    int64_t a = 0, b = 0;
    if (!strcmp(sub, "DEFAULT") || !strcmp(sub, "NONE") || !strcmp(sub, "GET")) {
      if (n != 2) goto bad;
      if (sub[0] == 'G') {
        o.lit(CC_LIT("FLT_STATE,"));
        switch (e.fault.mode) {
          case MODE_NONE: o.lit(CC_LIT("NONE,0")); break;
          case MODE_BOX: o.lit(CC_LIT("BOX,")); o.u(e.fault.box[0].k); break;
          case MODE_MBOX: o.lit(CC_LIT("MBOX,2")); break;
          case MODE_LIN: o.lit(CC_LIT("LIN,")); o.u(e.fault.lin.k); break;
          default: o.lit(CC_LIT("DEFAULT,0")); break;
        }
        o.ch(',');
        o.u(e.fault.noise ? e.fault.pct : 0);
        o.ch(',');
        o.hex8(faultDigest(e.fault));
        return;
      }
      commitDefault(e, sub[0] == 'D' ? MODE_DEFAULT : MODE_NONE);
      o.lit(CC_LIT("FLT_OK,"));
      o.lit(sub[0] == 'D' ? CC_LIT("DEFAULT") : CC_LIT("NONE"));
      return;
    }
    if (!strcmp(sub, "BOX")) {
      if (n < 3 || !parseUnsigned(f[2], a) || a < 1 || a > MAX_PINS || n != (uint8_t)(3 + 3 * a)) goto bad;
      Box tmp;
      if (!parseBox(e, f + 3, (uint8_t)a, tmp, err)) goto fail;
      commitDefault(e, MODE_BOX);
      e.fault.box[0] = tmp;
      o.lit(CC_LIT("FLT_OK,BOX,"));
      o.u((uint8_t)a);
      return;
    }
    if (!strcmp(sub, "MBOX")) {
      if (n < 4 || !parseUnsigned(f[2], a) || (a != 0 && a != 1) || !parseUnsigned(f[3], b) || b < 1 ||
          b > MAX_PINS || n != (uint8_t)(4 + 3 * b))
        goto bad;
      Box tmp;
      if (!parseBox(e, f + 4, (uint8_t)b, tmp, err)) goto fail;
      e.stage.box[a] = tmp;
      e.stage.has[a] = true;
      o.lit(CC_LIT("FLT_OK,MBOX,"));
      o.u((uint8_t)a);
      o.ch(',');
      o.u((uint8_t)b);
      return;
    }
    if (!strcmp(sub, "MCOMMIT")) {
      if (n != 3 || strcmp(f[2], "2") != 0 || !e.stage.has[0] || !e.stage.has[1]) goto bad;
      for (uint8_t i = 0; i < 2; ++i) {
        for (uint8_t t = 0; t < e.stage.box[i].k; ++t) {
          if (!isUsableFltPin(e.pins, e.stage.box[i].pin[t])) {
            err = E_BAD_FLT_PIN;
            goto fail;
          }
        }
      }
      Box s0 = e.stage.box[0];
      Box s1 = e.stage.box[1];
      commitDefault(e, MODE_MBOX);
      e.fault.box[0] = s0;
      e.fault.box[1] = s1;
      o.lit(CC_LIT("FLT_OK,MCOMMIT,2"));
      return;
    }
    if (!strcmp(sub, "LIN")) {
      if (n < 4 || !parseSigned(f[2], a) || !parseUnsigned(f[3], b) || b < 1 || b > MAX_PINS ||
          n != (uint8_t)(4 + 2 * b))
        goto bad;
      uint8_t k = (uint8_t)b;
      int64_t v = 0;
      for (uint8_t t = 0; t < k; ++t) {
        if (!parseUnsigned(f[4 + 2 * t], v) || !parseSigned(f[5 + 2 * t], v)) goto bad;
      }
      Lin tmp;
      tmp.k = k;
      for (uint8_t t = 0; t < k; ++t) {
        parseUnsigned(f[4 + 2 * t], v);
        if (!isUsableFltPin(e.pins, v)) {
          err = E_BAD_FLT_PIN;
          goto fail;
        }
        for (uint8_t j = 0; j < t; ++j) {
          if (tmp.pin[j] == (uint8_t)v) {
            err = E_BAD_FLT_PIN;
            goto fail;
          }
        }
        tmp.pin[t] = (uint8_t)v;
      }
      if (a < -2147483647LL - 1 || a > 2147483647LL) {
        err = E_BAD_FLT_RANGE;
        goto fail;
      }
      for (uint8_t t = 0; t < k; ++t) {
        parseSigned(f[5 + 2 * t], v);
        if (v < -100 || v > 100 || v == 0) {
          err = E_BAD_FLT_RANGE;
          goto fail;
        }
        tmp.w[t] = (int8_t)v;
      }
      tmp.threshold = (int32_t)a;
      commitDefault(e, MODE_LIN);
      e.fault.lin = tmp;
      o.lit(CC_LIT("FLT_OK,LIN,"));
      o.u(k);
      return;
    }
    if (!strcmp(sub, "NOISE")) {
      int64_t band = 0, pct = 0, seed = 0;
      if (n != 5 || !parseUnsigned(f[2], band) || !parseUnsigned(f[3], pct) || !parseUnsigned(f[4], seed) ||
          e.fault.mode != MODE_BOX)
        goto bad;
      if (band > 255 || pct > 100 || seed < 1 || seed > 4294967295LL) {
        err = E_BAD_FLT_RANGE;
        goto fail;
      }
      Box keep = e.fault.box[0];
      commitDefault(e, MODE_BOX);
      e.fault.box[0] = keep;
      e.fault.noise = true;
      e.fault.edge = (uint8_t)band;
      e.fault.pct = (uint8_t)pct;
      e.fault.seed = (uint32_t)seed;
      e.fault.state = (uint32_t)seed;
      o.lit(CC_LIT("FLT_OK,NOISE,"));
      o.u((uint8_t)band);
      o.ch(',');
      o.u((uint8_t)pct);
      return;
    }
  }
bad:
  err = E_BAD_FLT;
fail:
  writeErr(o, err);
}

// ---------------------------------------------------------------- CFG / T / CAP
inline bool ruleUsesOutsideOf(const Engine& e, const PinConfig& np) {
  const FaultConfig& f = e.fault;
  if (f.mode == MODE_BOX || f.mode == MODE_MBOX) {
    for (uint8_t i = 0; i < (f.mode == MODE_BOX ? 1 : 2); ++i) {
      for (uint8_t t = 0; t < f.box[i].k; ++t) {
        if (!isInput(np, f.box[i].pin[t])) return true;
      }
    }
  } else if (f.mode == MODE_LIN) {
    for (uint8_t t = 0; t < f.lin.k; ++t) {
      if (!isInput(np, f.lin.pin[t])) return true;
    }
  }
  return false;
}

// Validates CFG without changing anything. On success r.cfg holds the new
// pin set; the sketch re-drives pins, then calls applyConfig().
inline bool parseCfg(const Engine& e, char** f, uint8_t n, LineResult& r, Out& o) {
  int64_t cnt = 0;
  if (n < 2) { writeErr(o, E_FORMAT); return false; }
  if (!parseUnsigned(f[1], cnt) || cnt < MIN_INPUT_PINS || cnt > MAX_PINS) { writeErr(o, E_BAD_PIN); return false; }
  if (n != (uint8_t)(3 + cnt)) { writeErr(o, E_FORMAT); return false; }
  uint8_t pins[MAX_PINS + 1];
  for (uint8_t i = 0; i <= (uint8_t)cnt; ++i) {
    int64_t g = 0;
    if (!parseUnsigned(f[2 + i], g) || !isAllowedGpio(g)) { writeErr(o, E_BAD_PIN); return false; }
    pins[i] = (uint8_t)g;
  }
  for (uint8_t i = 0; i <= (uint8_t)cnt; ++i) {
    for (uint8_t j = (uint8_t)(i + 1); j <= (uint8_t)cnt; ++j) {
      if (pins[i] == pins[j]) { writeErr(o, E_BAD_PIN); return false; }
    }
  }
  r.cfg.count = (uint8_t)cnt;
  for (uint8_t i = 0; i < r.cfg.count; ++i) r.cfg.in[i] = pins[i];
  r.cfg.out = pins[r.cfg.count];
  if (ruleUsesOutsideOf(e, r.cfg)) { writeErr(o, E_FLT_PIN_CONFLICT); return false; }
  (void)e;
  return true;
}

inline void applyConfig(Engine& e, const PinConfig& np, char* reply, size_t cap) {
  e.pins = np;
  clearStage(e);
  Out o(reply, cap);
  o.lit(CC_LIT("CFG_OK,"));
  o.u(np.count);
  for (uint8_t i = 0; i < np.count; ++i) {
    o.ch(',');
    o.u(np.in[i]);
  }
  o.ch(',');
  o.u(np.out);
}

inline bool parseTest(const Engine& e, char** f, uint8_t n, LineResult& r, Out& o) {
  if (n < 4) { writeErr(o, E_FORMAT); return false; }
  int64_t eid = 0, cnt = 0;
  if (!parseUnsigned(f[1], eid) || !parseUnsigned(f[2], cnt)) { writeErr(o, E_VALUE); return false; }
  uint8_t k = e.pins.count;
  if (cnt != k || (n != (uint8_t)(3 + k) && n != (uint8_t)(4 + k))) { writeErr(o, E_FORMAT); return false; }
  for (uint8_t i = 0; i < k; ++i) {
    int64_t c = 0;
    if (!parseUnsigned(f[3 + i], c) || c > 255) { writeErr(o, E_VALUE); return false; }
    r.codes[i] = (uint8_t)c;
  }
  r.settle = -1;
  if (n == (uint8_t)(4 + k)) {
    int64_t s = 0;
    if (!parseUnsigned(f[3 + k], s) || s > 10000) { writeErr(o, E_VALUE); return false; }
    r.settle = (int32_t)s;
  }
  r.eid = (unsigned long long)eid;
  return true;
}

// R,<id>,<P|F>,<1 per input>,<out_active>,<out_working>
inline void formatResult(char* reply, size_t cap, unsigned long long eid, bool failed, uint8_t inputs) {
  Out o(reply, cap);
  o.lit(CC_LIT("R,"));
  o.u(eid);
  o.ch(',');
  o.ch(failed ? 'F' : 'P');
  for (uint8_t i = 0; i < inputs; ++i) o.lit(CC_LIT(",1"));
  o.ch(',');
  o.ch(failed ? '0' : '1');
  o.ch(',');
  o.ch(failed ? '0' : '1');
}

inline void writeCap(const Engine& e, Out& o) {
  o.lit(CC_LIT("CAP,"));
  o.lit(e.board);
  for (uint8_t g = 2; g <= 21; ++g) {
    if (g == 14 || g == 15) continue;
    o.ch(',');
    o.pinLabel(g);
    o.ch(':');
    o.ch(e.capFn != NULL ? e.capFn(g) : 'P');
  }
}

// Handles one line (without newline). For ACT_REPLY, ACT_SAFE the reply text
// is already in `reply`. For ACT_CFG the reply is produced by applyConfig()
// after the sketch re-drives the pins. For ACT_TEST the sketch drives the
// pins, calls faultFails(), then formatResult(). A rejected line (any error)
// is an ACT_REPLY holding the error and leaves every state untouched.
inline void processLine(Engine& e, char* line, LineResult& r, char* reply, size_t cap) {
  Out o(reply, cap);
  r.action = ACT_REPLY;
  if (!strcmp(line, "H")) {
    o.lit(CC_LIT("READY,NANO_18PIN_V2"));
    return;
  }
  if (!strcmp(line, "SAFE")) {
    r.action = ACT_SAFE;
    o.lit(CC_LIT("SAFE_OK"));
    return;
  }
  if (!strcmp(line, "CAP")) {
    writeCap(e, o);
    return;
  }
  char* f[MAX_FIELDS];
  uint16_t total = splitFields(line, f, MAX_FIELDS);
  if (total > MAX_FIELDS) {
    writeErr(o, E_FORMAT);
    return;
  }
  uint8_t n = (uint8_t)total;
  if (!strcmp(f[0], "FLT")) {
    handleFlt(e, f, n, o);
    return;
  }
  for (uint8_t i = 0; i < n; ++i) {
    if (f[i][0] == '\0') {
      writeErr(o, E_FORMAT);
      return;
    }
  }
  if (!strcmp(f[0], "CFG")) {
    if (parseCfg(e, f, n, r, o)) r.action = ACT_CFG;
  } else if (!strcmp(f[0], "T")) {
    if (parseTest(e, f, n, r, o)) r.action = ACT_TEST;
  } else {
    writeErr(o, E_FORMAT);
  }
}

}  // namespace cc

#endif  // CHIPCHECK_FAULT_RULES_H
