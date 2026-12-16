/*
 * ChipCheck 18-Pin Option A Fault Controller for Arduino Nano
 *
 * Pin Pool (18 pins total; D0/D1 UART and A0/A1 are excluded):
 *   D2..D13 (GPIO 2..13) and A2..A7 (GPIO 16..21)
 *   - 17 input pins driven per test (configurable via CFG command)
 *   - 1 testing/output pin selected from the UI (default D10; ON = PASS, OFF = FAIL)
 *
 * Hardware note:
 *   Arduino Nano 33 IoT / Nano 33 BLE supports all 18 pins (including A6/A7
 *   as digital/PWM outputs). On a classic ATmega328P Nano, A6 and A7 (20, 21)
 *   are analog-input-only in silicon; use a Nano 33 board or configure a subset
 *   (4..16 inputs) via CFG if using a classic Nano.
 *
 * Serial Protocol (115200 baud, newline-delimited ASCII, '\r' ignored):
 *   Pi -> Nano: H\n
 *   Nano -> Pi: READY,NANO_18PIN_V2\n
 *
 *   Pi -> Nano: CFG,<n>,<in1>,...,<inN>,<out_pin>\n
 *   Nano -> Pi: CFG_OK,<n>,<in1>,...,<inN>,<out_pin>\n  (or ERR,BAD_PIN\n)
 *
 *   Pi -> Nano: T,<id>,<n>,<pwm1>,...,<pwmN>[,<settle_ms>]\n
 *   Nano -> Pi: R,<id>,<P|F>,<in1_ok>,...,<inN_ok>,<out_active>,<out_working>\n
 *
 *   Pi -> Nano: SAFE\n
 *   Nano -> Pi: SAFE_OK\n
 *
 *   Fault profile (see docs/handoff/fault-profile-contract.md, logic in fault_rules.h):
 *   FLT,DEFAULT | FLT,NONE | FLT,BOX,... | FLT,LIN,... | FLT,MBOX,... | FLT,MCOMMIT,2 |
 *   FLT,NOISE,... | FLT,GET, plus CAP. The default rule is the Option A window below.
 */

#include <Arduino.h>
#include <stdlib.h>
#include <string.h>

#include "fault_rules.h"

// ============================================================================
// MODIFIER SECTION: Pin pool limits, default wiring & Option A fault window
// ============================================================================
static const unsigned long DEFAULT_SETTLE_MS = 300;
static const bool OUTPUT_LED_ACTIVE_HIGH = true;

// Option A default rule (FLT,DEFAULT, active after every boot/reset): the
// output LED fails (physically OFF) whenever ALL active input pins
// simultaneously lie within [23, 232] (cc::DEFAULT_LOW_CODE/HIGH_CODE in
// fault_rules.h, 0.30..3.00 V-equivalent on a 3.3 V scale).
// ============================================================================

// Board token reported by CAP.
#if defined(CHIPCHECK_BOARD_MOCK)
static const char BOARD_NAME[] PROGMEM = "MOCK";
#elif defined(ARDUINO_AVR_NANO_EVERY)
static const char BOARD_NAME[] PROGMEM = "NANO_EVERY";
#elif defined(ARDUINO_AVR_NANO)
static const char BOARD_NAME[] PROGMEM = "NANO_CLASSIC";
#elif defined(ARDUINO_SAMD_NANO_33_IOT)
static const char BOARD_NAME[] PROGMEM = "NANO_33_IOT";
#elif defined(ARDUINO_ARDUINO_NANO33BLE)
static const char BOARD_NAME[] PROGMEM = "NANO_33_BLE";
#else
static const char BOARD_NAME[] PROGMEM = "UNKNOWN";
#endif

static cc::Engine engine;  // pin config + committed rule + staged MBOX clauses

static char lineBuffer[256];
static uint8_t lineLength = 0;
static bool discardingLine = false;

// P = PWM capable, D = digital output only (HIGH when code >= 128),
// X = cannot drive (A6/A7 are analog-input-only on the classic Nano).
static char capabilityOf(uint8_t gpio) {
#if defined(ARDUINO_AVR_NANO) && !defined(ARDUINO_AVR_NANO_EVERY)
  if (gpio == 20 || gpio == 21) {
    return 'X';
  }
#endif
#ifdef digitalPinHasPWM
  return digitalPinHasPWM(gpio) ? 'P' : 'D';
#else
  (void)gpio;
  return 'P';
#endif
}

static void driveInputPin(uint8_t pin, uint8_t pwm) {
#ifdef digitalPinHasPWM
  if (digitalPinHasPWM(pin)) {
    analogWrite(pin, pwm);
  } else {
    digitalWrite(pin, pwm >= 128 ? HIGH : LOW);
  }
#else
  analogWrite(pin, pwm);
#endif
}

static void drivePinOff(uint8_t pin) {
#ifdef digitalPinHasPWM
  if (digitalPinHasPWM(pin)) {
    analogWrite(pin, 0);
  }
#endif
  digitalWrite(pin, LOW);
}

static void driveOutputsSafe() {
  for (uint8_t i = 0; i < engine.pins.count; ++i) {
    drivePinOff(engine.pins.in[i]);
  }
  digitalWrite(engine.pins.out, OUTPUT_LED_ACTIVE_HIGH ? LOW : HIGH);
}

static void initConfiguredPins() {
  for (uint8_t i = 0; i < engine.pins.count; ++i) {
    pinMode(engine.pins.in[i], OUTPUT);
  }
  pinMode(engine.pins.out, OUTPUT);
  driveOutputsSafe();
}

static void handleLine(char *line) {
  char reply[cc::REPLY_MAX];
  cc::LineResult r;
  cc::processLine(engine, line, r, reply, sizeof(reply));

  switch (r.action) {
    case cc::ACT_SAFE:
      driveOutputsSafe();
      break;
    case cc::ACT_CFG:
      // Same order as before: park the old pins, switch, re-init, then reply.
      driveOutputsSafe();
      cc::applyConfig(engine, r.cfg, reply, sizeof(reply));
      initConfiguredPins();
      break;
    case cc::ACT_TEST: {
      for (uint8_t i = 0; i < engine.pins.count; ++i) {
        driveInputPin(engine.pins.in[i], r.codes[i]);
      }
      // The Nano evaluates the committed fault rule and physically drives the
      // output pin OFF when triggered (ON when passing) so hardware and UI agree.
      bool failed = cc::faultFails(engine, r.codes);
      bool outActive = !failed;
      digitalWrite(engine.pins.out, (outActive == OUTPUT_LED_ACTIVE_HIGH) ? HIGH : LOW);
      unsigned long settleMs = (r.settle < 0) ? DEFAULT_SETTLE_MS : (unsigned long)r.settle;
      if (settleMs > 0) {
        delay(settleMs);
      }
      cc::formatResult(reply, sizeof(reply), r.eid, failed, engine.pins.count);
      break;
    }
    default:
      break;
  }
  Serial.println(reply);
}

void setup() {
  cc::engineInit(engine, BOARD_NAME, capabilityOf);
  initConfiguredPins();
  Serial.begin(115200);
}

void loop() {
  while (Serial.available() > 0) {
    char ch = (char)Serial.read();
    if (ch == '\r') {
      continue;
    }
    if (ch == '\n') {
      if (!discardingLine && lineLength > 0) {
        lineBuffer[lineLength] = '\0';
        handleLine(lineBuffer);
      }
      lineLength = 0;
      discardingLine = false;
    } else if (discardingLine) {
      // Rest of an over-long line: already answered ERR,TOO_LONG, apply nothing.
    } else if (lineLength < sizeof(lineBuffer) - 1) {
      lineBuffer[lineLength++] = ch;
    } else {
      lineLength = 0;
      discardingLine = true;
      Serial.println(F("ERR,TOO_LONG"));
    }
  }
}
