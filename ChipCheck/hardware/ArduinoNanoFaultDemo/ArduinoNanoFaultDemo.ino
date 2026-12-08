/*
 * ChipCheck variable-dimension seeded fault demo for a 3.3 V Arduino Nano.
 * The host sends one configuration (4..20 inputs and code intervals), then
 * sends tests sequentially. Two PCA9685 boards provide up to 32 PWM channels.
 * The failure is intentionally injected here; no real circuit is measured.
 *
 * Serial protocol, 115200 baud, newline delimited:
 *   H\n                                      -> READY\n
 *   C,<n>,<lo1>,<hi1>,...<lon>,<hin>\n     -> CFG,<n>\n
 *   T,<id>,<n>,<code1>,...,<coden>\n       -> R,<id>,P|F\n
 */

#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
#include <stdlib.h>
#include <string.h>

const uint8_t MAX_INPUTS = 20;
const uint8_t MIN_INPUTS = 4;
const uint8_t BUZZER_SIGNAL_PIN = 9;
const uint8_t STATUS_LED_PIN = LED_BUILTIN;
const uint16_t PWM_FULL_SCALE = 4095;
const unsigned long SETTLE_MS = 500;
const unsigned long BEEP_ON_MS = 100;
const unsigned long BEEP_GAP_MS = 80;
const unsigned long STATUS_FLASH_MS = 100;
const bool BUZZER_ACTIVE_HIGH = true;

Adafruit_PWMServoDriver pwmA(0x40);
Adafruit_PWMServoDriver pwmB(0x41);
uint8_t inputCount = 0;
uint8_t faultLow[MAX_INPUTS];
uint8_t faultHigh[MAX_INPUTS];
char lineBuffer[192];
uint8_t lineLength = 0;

bool parseNumber(char *text, unsigned long &value) {
  if (text == NULL || *text == '\0') return false;
  char *end = NULL;
  value = strtoul(text, &end, 10);
  return end != text && *end == '\0';
}

bool setPwmChannel(uint8_t channel, uint8_t code) {
  uint16_t duty = ((uint32_t)code * PWM_FULL_SCALE + 127) / 255;
  if (channel < 16) pwmA.setPin(channel, duty, false);
  else pwmB.setPin(channel - 16, duty, false);
  return true;
}

void printError(const __FlashStringHelper *message) {
  Serial.print(F("ERR,"));
  Serial.println(message);
}

void configureFault(char *line) {
  char *fields[2 + MAX_INPUTS * 2];
  uint8_t count = 0;
  char *token = strtok(line, ",");
  while (token != NULL && count < 2 + MAX_INPUTS * 2) {
    fields[count++] = token;
    token = strtok(NULL, ",");
  }
  unsigned long n;
  if (token != NULL || count < 10 || strcmp(fields[0], "C") != 0 ||
      !parseNumber(fields[1], n) || n < MIN_INPUTS || n > MAX_INPUTS ||
      count != 2 + 2 * n) {
    printError(F("CONFIG_FORMAT"));
    return;
  }
  for (uint8_t i = 0; i < n; ++i) {
    unsigned long lo, hi;
    if (!parseNumber(fields[2 + 2 * i], lo) ||
        !parseNumber(fields[3 + 2 * i], hi) || lo > 255 || hi > 255 || lo > hi) {
      printError(F("CONFIG_RANGE"));
      return;
    }
    faultLow[i] = (uint8_t)lo;
    faultHigh[i] = (uint8_t)hi;
  }
  inputCount = (uint8_t)n;
  for (uint8_t i = 0; i < inputCount; ++i) setPwmChannel(i, 0);
  digitalWrite(STATUS_LED_PIN, LOW);
  Serial.print(F("CFG,"));
  Serial.println(inputCount);
}

void runTest(char *line) {
  char *fields[3 + MAX_INPUTS];
  uint8_t count = 0;
  char *token = strtok(line, ",");
  while (token != NULL && count < 3 + MAX_INPUTS) {
    fields[count++] = token;
    token = strtok(NULL, ",");
  }
  unsigned long id, n;
  if (token != NULL || inputCount < MIN_INPUTS || count != 3 + inputCount ||
      strcmp(fields[0], "T") != 0 || !parseNumber(fields[1], id) ||
      !parseNumber(fields[2], n) || n != inputCount) {
    printError(F("TEST_FORMAT"));
    return;
  }

  uint8_t codes[MAX_INPUTS];
  for (uint8_t i = 0; i < inputCount; ++i) {
    unsigned long value;
    if (!parseNumber(fields[3 + i], value) || value > 255) {
      printError(F("TEST_VALUE"));
      return;
    }
    codes[i] = (uint8_t)value;
  }

  for (uint8_t i = 0; i < inputCount; ++i) setPwmChannel(i, codes[i]);
  digitalWrite(STATUS_LED_PIN, HIGH);
  delay(60);
  digitalWrite(STATUS_LED_PIN, LOW);
  delay(SETTLE_MS);

  bool failed = true;
  for (uint8_t i = 0; i < inputCount; ++i) {
    if (codes[i] < faultLow[i] || codes[i] > faultHigh[i]) {
      failed = false;
      break;
    }
  }

  if (!failed) {
    digitalWrite(BUZZER_SIGNAL_PIN, BUZZER_ACTIVE_HIGH ? HIGH : LOW);
    delay(BEEP_ON_MS);
    digitalWrite(BUZZER_SIGNAL_PIN, BUZZER_ACTIVE_HIGH ? LOW : HIGH);
    delay(BEEP_GAP_MS);
    digitalWrite(BUZZER_SIGNAL_PIN, BUZZER_ACTIVE_HIGH ? HIGH : LOW);
    delay(BEEP_ON_MS);
    digitalWrite(BUZZER_SIGNAL_PIN, BUZZER_ACTIVE_HIGH ? LOW : HIGH);
  } else {
    digitalWrite(BUZZER_SIGNAL_PIN, BUZZER_ACTIVE_HIGH ? LOW : HIGH);
    for (uint8_t k = 0; k < 3; ++k) {
      digitalWrite(STATUS_LED_PIN, HIGH);
      delay(STATUS_FLASH_MS);
      digitalWrite(STATUS_LED_PIN, LOW);
      delay(STATUS_FLASH_MS);
    }
    digitalWrite(STATUS_LED_PIN, HIGH);
  }

  Serial.print(F("R,"));
  Serial.print(id);
  Serial.print(',');
  Serial.println(failed ? 'F' : 'P');
}

void handleLine(char *line) {
  if (strcmp(line, "H") == 0) {
    Serial.println(F("READY"));
  } else if (line[0] == 'C' && line[1] == ',') {
    configureFault(line);
  } else if (line[0] == 'T' && line[1] == ',') {
    runTest(line);
  } else {
    printError(F("COMMAND"));
  }
}

void setup() {
  pinMode(BUZZER_SIGNAL_PIN, OUTPUT);
  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(BUZZER_SIGNAL_PIN, BUZZER_ACTIVE_HIGH ? LOW : HIGH);
  digitalWrite(STATUS_LED_PIN, LOW);
  Serial.begin(115200);
  Wire.begin();
  pwmA.begin();
  pwmB.begin();
  pwmA.setPWMFreq(1000);
  pwmB.setPWMFreq(1000);
  for (uint8_t i = 0; i < 16; ++i) pwmA.setPWM(i, 0, 0);
  for (uint8_t i = 0; i < 16; ++i) pwmB.setPWM(i, 0, 0);
}

void loop() {
  while (Serial.available() > 0) {
    char ch = (char)Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      lineBuffer[lineLength] = '\0';
      if (lineLength > 0) handleLine(lineBuffer);
      lineLength = 0;
    } else if (lineLength < sizeof(lineBuffer) - 1) {
      lineBuffer[lineLength++] = ch;
    } else {
      lineLength = 0;
      printError(F("LINE_TOO_LONG"));
    }
  }
}
