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
 *   Nano -> Pi: READY,NANO_18PIN_V1\n
 *
 *   Pi -> Nano: CFG,<n>,<in1>,...,<inN>,<out_pin>\n
 *   Nano -> Pi: CFG_OK,<n>,<in1>,...,<inN>,<out_pin>\n  (or ERR,BAD_PIN\n)
 *
 *   Pi -> Nano: T,<id>,<n>,<pwm1>,...,<pwmN>[,<settle_ms>]\n
 *   Nano -> Pi: R,<id>,<P|F>,<in1_ok>,...,<inN_ok>,<out_active>,<out_working>\n
 *
 *   Pi -> Nano: SAFE\n
 *   Nano -> Pi: SAFE_OK\n
 */

#include <Arduino.h>
#include <stdlib.h>
#include <string.h>

// ============================================================================
// MODIFIER SECTION: Pin pool limits, default wiring & Option A fault window
// ============================================================================
static const uint8_t MIN_INPUT_PINS = 4;
static const uint8_t MAX_INPUT_PINS = 17;

static const uint8_t DEFAULT_OUTPUT_PIN = 10; // D10
static const unsigned long DEFAULT_SETTLE_MS = 300;
static const bool OUTPUT_LED_ACTIVE_HIGH = true;

// Option A fault table: output LED fails (physically OFF) whenever ALL active
// input pins simultaneously lie within [FAULT_LOW_CODE, FAULT_HIGH_CODE].
// 23..232 on 0..255 corresponds to 0.30..3.00 V-equivalent on a 3.3 V scale.
static const uint8_t FAULT_LOW_CODE = 23;
static const uint8_t FAULT_HIGH_CODE = 232;
// ============================================================================

// Default 17 input pins: D2..D9, D11..D13, A2..A7 (A0=14, A1=15 excluded)
static uint8_t inputCount = 17;
static uint8_t inputPins[MAX_INPUT_PINS] = {
  2, 3, 4, 5, 6, 7, 8, 9,
  11, 12, 13,
  16, 17, 18, 19, 20, 21
};
static uint8_t outputPin = DEFAULT_OUTPUT_PIN;

static char lineBuffer[256];
static uint8_t lineLength = 0;

static bool isAllowedPin(unsigned long pin) {
  // Explicitly permit D2..D13 (2..13) and A2..A7 (16..21).
  // Rejects D0/D1 (0/1 UART) and A0/A1 (14/15).
  return (pin >= 2 && pin <= 13) || (pin >= 16 && pin <= 21);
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
  for (uint8_t i = 0; i < inputCount; ++i) {
    drivePinOff(inputPins[i]);
  }
  digitalWrite(outputPin, OUTPUT_LED_ACTIVE_HIGH ? LOW : HIGH);
}

static void initConfiguredPins() {
  for (uint8_t i = 0; i < inputCount; ++i) {
    pinMode(inputPins[i], OUTPUT);
  }
  pinMode(outputPin, OUTPUT);
  driveOutputsSafe();
}

static bool isFaultTriggered(const uint8_t pwm[], uint8_t count) {
  for (uint8_t i = 0; i < count; ++i) {
    if (pwm[i] < FAULT_LOW_CODE || pwm[i] > FAULT_HIGH_CODE) {
      return false;
    }
  }
  return true;
}

static bool parseUnsigned(const char *text, unsigned long &value) {
  if (text == NULL || *text == '\0') {
    return false;
  }
  for (const char *p = text; *p != '\0'; ++p) {
    if (*p < '0' || *p > '9') {
      return false;
    }
  }
  char *end = NULL;
  value = strtoul(text, &end, 10);
  return end != text && *end == '\0';
}

static uint8_t tokenize(char *line, char *fields[], uint8_t maxFields) {
  uint8_t count = 0;
  char *token = strtok(line, ",");
  while (token != NULL) {
    if (count < maxFields) {
      fields[count] = token;
    }
    ++count;
    token = strtok(NULL, ",");
  }
  return count;
}

static void handleConfigure(char *fields[], uint8_t count) {
  // Expected: CFG,<n>,<in1>,...,<inN>,<out_pin>
  if (count < 2) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  unsigned long n = 0;
  if (!parseUnsigned(fields[1], n) || n < MIN_INPUT_PINS || n > MAX_INPUT_PINS) {
    Serial.println(F("ERR,BAD_PIN"));
    return;
  }
  if (count != (uint8_t)(3 + n)) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  unsigned long parsedPins[MAX_INPUT_PINS + 1];
  for (uint8_t i = 0; i < (uint8_t)(n + 1); ++i) {
    if (!parseUnsigned(fields[2 + i], parsedPins[i]) || !isAllowedPin(parsedPins[i])) {
      Serial.println(F("ERR,BAD_PIN"));
      return;
    }
  }

  // Ensure all n + 1 pins are pairwise distinct
  for (uint8_t i = 0; i < (uint8_t)(n + 1); ++i) {
    for (uint8_t j = (uint8_t)(i + 1); j < (uint8_t)(n + 1); ++j) {
      if (parsedPins[i] == parsedPins[j]) {
        Serial.println(F("ERR,BAD_PIN"));
        return;
      }
    }
  }

  driveOutputsSafe();
  inputCount = (uint8_t)n;
  for (uint8_t i = 0; i < inputCount; ++i) {
    inputPins[i] = (uint8_t)parsedPins[i];
  }
  outputPin = (uint8_t)parsedPins[inputCount];
  initConfiguredPins();

  Serial.print(F("CFG_OK,"));
  Serial.print(inputCount);
  for (uint8_t i = 0; i < inputCount; ++i) {
    Serial.print(',');
    Serial.print(inputPins[i]);
  }
  Serial.print(',');
  Serial.println(outputPin);
}

static void handleTest(char *fields[], uint8_t count) {
  // Expected: T,<id>,<n>,<pwm1>,...,<pwmN>[,<settle_ms>]
  if (count < 4) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  unsigned long experimentId = 0;
  unsigned long n = 0;
  if (!parseUnsigned(fields[1], experimentId) || !parseUnsigned(fields[2], n)) {
    Serial.println(F("ERR,VALUE"));
    return;
  }
  if (n != inputCount || (count != (uint8_t)(3 + inputCount) && count != (uint8_t)(4 + inputCount))) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  uint8_t pwm[MAX_INPUT_PINS];
  for (uint8_t i = 0; i < inputCount; ++i) {
    unsigned long val = 0;
    if (!parseUnsigned(fields[3 + i], val) || val > 255) {
      Serial.println(F("ERR,VALUE"));
      return;
    }
    pwm[i] = (uint8_t)val;
  }

  unsigned long settleMs = DEFAULT_SETTLE_MS;
  if (count == (uint8_t)(4 + inputCount)) {
    if (!parseUnsigned(fields[3 + inputCount], settleMs) || settleMs > 10000) {
      Serial.println(F("ERR,VALUE"));
      return;
    }
  }

  for (uint8_t i = 0; i < inputCount; ++i) {
    driveInputPin(inputPins[i], pwm[i]);
  }

  // Option A: Nano checks the fault box and physically drives the output pin
  // OFF when triggered (and ON when passing) so hardware and UI always agree.
  bool failed = isFaultTriggered(pwm, inputCount);
  bool outActive = !failed;
  bool outWorking = !failed;
  digitalWrite(
    outputPin,
    (outActive == OUTPUT_LED_ACTIVE_HIGH) ? HIGH : LOW
  );

  if (settleMs > 0) {
    delay(settleMs);
  }

  Serial.print(F("R,"));
  Serial.print(experimentId);
  Serial.print(',');
  Serial.print(failed ? 'F' : 'P');
  for (uint8_t i = 0; i < inputCount; ++i) {
    Serial.print(F(",1"));
  }
  Serial.print(',');
  Serial.print(outActive ? '1' : '0');
  Serial.print(',');
  Serial.println(outWorking ? '1' : '0');
}

static void handleLine(char *line) {
  if (strcmp(line, "H") == 0) {
    Serial.println(F("READY,NANO_18PIN_V1"));
    return;
  }
  if (strcmp(line, "SAFE") == 0) {
    driveOutputsSafe();
    Serial.println(F("SAFE_OK"));
    return;
  }

  char *fields[24];
  uint8_t count = tokenize(line, fields, 24);
  if (count == 0 || count > 24) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  if (strcmp(fields[0], "CFG") == 0) {
    handleConfigure(fields, count);
  } else if (strcmp(fields[0], "T") == 0) {
    handleTest(fields, count);
  } else {
    Serial.println(F("ERR,FORMAT"));
  }
}

void setup() {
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
      lineBuffer[lineLength] = '\0';
      if (lineLength > 0) {
        handleLine(lineBuffer);
      }
      lineLength = 0;
    } else if (lineLength < sizeof(lineBuffer) - 1) {
      lineBuffer[lineLength++] = ch;
    } else {
      lineLength = 0;
      Serial.println(F("ERR,TOO_LONG"));
    }
  }
}
