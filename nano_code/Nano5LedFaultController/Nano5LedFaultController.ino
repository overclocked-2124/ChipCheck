/*
 * ChipCheck 5-LED Option A Fault Controller for Arduino Nano
 *
 * Wiring:
 *   - 4 dependent input LEDs connected to PWM pins (configurable below or at
 *     runtime via the CFG command from Raspberry Pi bench_config.json)
 *   - 1 output status LED connected to a digital pin (ON = PASS, OFF = FAIL)
 *   - Connected to Raspberry Pi over USB serial (/dev/ttyUSB0 at 115200 baud)
 *
 * Serial Protocol (115200 baud, newline-delimited ASCII, '\r' ignored):
 *   Pi -> Nano: H\n
 *   Nano -> Pi: READY,NANO_5LED_V1\n
 *
 *   Pi -> Nano: CFG,<p1>,<p2>,<p3>,<p4>,<out_pin>\n
 *   Nano -> Pi: CFG_OK,<p1>,<p2>,<p3>,<p4>,<out_pin>\n  (or ERR,BAD_PIN\n)
 *
 *   Pi -> Nano: T,<id>,<pwm1>,<pwm2>,<pwm3>,<pwm4>[,<settle_ms>]\n
 *   Nano -> Pi: R,<id>,<P|F>,1,1,1,1,<out_active>,<out_working>\n
 *
 *   Pi -> Nano: SAFE\n
 *   Nano -> Pi: SAFE_OK\n
 */

#include <Arduino.h>
#include <stdlib.h>
#include <string.h>

// ============================================================================
// MODIFIER SECTION: Editable hardware pin defaults & Option A fault boxes
// Change these defaults here, OR override all 5 pins dynamically from
// raspberry_code/bench_config.json via the CFG serial command without reflashing.
// ============================================================================
#define DEFAULT_INPUT_LED_1_PIN 3    // PWM (D3 on classic Nano)
#define DEFAULT_INPUT_LED_2_PIN 5    // PWM (D5 on classic Nano)
#define DEFAULT_INPUT_LED_3_PIN 6    // PWM (D6 on classic Nano)
#define DEFAULT_INPUT_LED_4_PIN 9    // PWM (D9 on classic Nano)
#define DEFAULT_OUTPUT_LED_PIN  10   // Digital output LED (D10 on classic Nano)

#define DEFAULT_SETTLE_MS       300
#define OUTPUT_LED_ACTIVE_HIGH  true

// Valid GPIO pin bounds (avoid UART RX=0 and TX=1; A0..A5 map to 14..19)
static const uint8_t MIN_ALLOWED_PIN = 2;
static const uint8_t MAX_ALLOWED_PIN = 19;

struct FaultBox {
  uint8_t low[4];
  uint8_t high[4];
};

// Option A fault table: output LED fails (physically OFF) whenever ALL 4
// dependent input LED PWM codes simultaneously lie inside any FaultBox.
// Default box matches MockNanoDriver: led1=[62..193], led2=[78..216],
// led3=[39..193], led4=[54..185] (0..255 = 0.0..3.3 V equivalent).
static const FaultBox FAULT_BOXES[] = {
  { { 62, 78, 39, 54 }, { 193, 216, 193, 185 } }
};
static const size_t NUM_FAULT_BOXES = sizeof(FAULT_BOXES) / sizeof(FAULT_BOXES[0]);
// ============================================================================

static uint8_t inputPins[4] = {
  DEFAULT_INPUT_LED_1_PIN,
  DEFAULT_INPUT_LED_2_PIN,
  DEFAULT_INPUT_LED_3_PIN,
  DEFAULT_INPUT_LED_4_PIN
};
static uint8_t outputPin = DEFAULT_OUTPUT_LED_PIN;

static char lineBuffer[96];
static uint8_t lineLength = 0;

static void driveOutputsSafe() {
  for (uint8_t i = 0; i < 4; ++i) {
    analogWrite(inputPins[i], 0);
    digitalWrite(inputPins[i], LOW);
  }
  digitalWrite(outputPin, OUTPUT_LED_ACTIVE_HIGH ? LOW : HIGH);
}

static void initConfiguredPins() {
  for (uint8_t i = 0; i < 4; ++i) {
    pinMode(inputPins[i], OUTPUT);
  }
  pinMode(outputPin, OUTPUT);
  driveOutputsSafe();
}

static bool isFaultTriggered(const uint8_t pwm[4]) {
  for (size_t b = 0; b < NUM_FAULT_BOXES; ++b) {
    bool insideBox = true;
    for (uint8_t i = 0; i < 4; ++i) {
      if (pwm[i] < FAULT_BOXES[b].low[i] || pwm[i] > FAULT_BOXES[b].high[i]) {
        insideBox = false;
        break;
      }
    }
    if (insideBox) {
      return true;
    }
  }
  return false;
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
  // Expected: CFG,p1,p2,p3,p4,out_pin
  if (count != 6) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  unsigned long parsedPins[5];
  for (uint8_t i = 0; i < 5; ++i) {
    if (!parseUnsigned(fields[i + 1], parsedPins[i]) ||
        parsedPins[i] < MIN_ALLOWED_PIN || parsedPins[i] > MAX_ALLOWED_PIN) {
      Serial.println(F("ERR,BAD_PIN"));
      return;
    }
  }

  // Ensure all 5 configured pins are pairwise distinct
  for (uint8_t i = 0; i < 5; ++i) {
    for (uint8_t j = i + 1; j < 5; ++j) {
      if (parsedPins[i] == parsedPins[j]) {
        Serial.println(F("ERR,BAD_PIN"));
        return;
      }
    }
  }

  driveOutputsSafe();
  for (uint8_t i = 0; i < 4; ++i) {
    inputPins[i] = (uint8_t)parsedPins[i];
  }
  outputPin = (uint8_t)parsedPins[4];
  initConfiguredPins();

  Serial.print(F("CFG_OK,"));
  for (uint8_t i = 0; i < 4; ++i) {
    Serial.print(inputPins[i]);
    Serial.print(',');
  }
  Serial.println(outputPin);
}

static void handleTest(char *fields[], uint8_t count) {
  // Expected: T,id,pwm1,pwm2,pwm3,pwm4[,settle_ms]
  if (count != 6 && count != 7) {
    Serial.println(F("ERR,FORMAT"));
    return;
  }

  unsigned long experimentId = 0;
  if (!parseUnsigned(fields[1], experimentId)) {
    Serial.println(F("ERR,VALUE"));
    return;
  }

  uint8_t pwm[4];
  for (uint8_t i = 0; i < 4; ++i) {
    unsigned long val = 0;
    if (!parseUnsigned(fields[2 + i], val) || val > 255) {
      Serial.println(F("ERR,VALUE"));
      return;
    }
    pwm[i] = (uint8_t)val;
  }

  unsigned long settleMs = DEFAULT_SETTLE_MS;
  if (count == 7) {
    if (!parseUnsigned(fields[6], settleMs) || settleMs > 10000) {
      Serial.println(F("ERR,VALUE"));
      return;
    }
  }

  // Apply the 4 dependent input LED PWM levels
  for (uint8_t i = 0; i < 4; ++i) {
    analogWrite(inputPins[i], pwm[i]);
  }

  // Option A: Nano checks the fault box and physically drives the output LED
  // OFF when triggered (and ON when passing) so hardware and UI always agree.
  bool failed = isFaultTriggered(pwm);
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
  Serial.print(F(",1,1,1,1,"));
  Serial.print(outActive ? '1' : '0');
  Serial.print(',');
  Serial.println(outWorking ? '1' : '0');
}

static void handleLine(char *line) {
  if (strcmp(line, "H") == 0) {
    Serial.println(F("READY,NANO_5LED_V1"));
    return;
  }
  if (strcmp(line, "SAFE") == 0) {
    driveOutputsSafe();
    Serial.println(F("SAFE_OK"));
    return;
  }

  char *fields[8];
  uint8_t count = tokenize(line, fields, 8);
  if (count == 0) {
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
