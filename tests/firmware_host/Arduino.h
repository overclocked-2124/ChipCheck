// Host shim for the few Arduino APIs Nano18PinFaultController.ino uses.
// Not for flashing. Board token for CAP is MOCK and every pin reports P
// (digitalPinHasPWM is intentionally left undefined).
#ifndef CHIPCHECK_HOST_ARDUINO_H
#define CHIPCHECK_HOST_ARDUINO_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <deque>
#include <string>

#define CHIPCHECK_BOARD_MOCK 1
#define PROGMEM
#define HIGH 1
#define LOW 0
#define OUTPUT 1

class __FlashStringHelper;
#define F(s) (reinterpret_cast<const __FlashStringHelper *>(s))

struct HostSerial {
  std::deque<char> rx;
  std::string tx;

  void begin(unsigned long) {}
  int available() { return (int)rx.size(); }
  int read() {
    if (rx.empty()) return -1;
    char c = rx.front();
    rx.pop_front();
    return (unsigned char)c;
  }
  void print(const char *s) { tx += s; }
  void print(char c) { tx += c; }
  void print(const __FlashStringHelper *s) { tx += reinterpret_cast<const char *>(s); }
  void println(const char *s) { tx += s; tx += '\n'; }
  void println(const __FlashStringHelper *s) { print(s); tx += '\n'; }
};
extern HostSerial Serial;

// Pin traffic is recorded so the host main can show the output LED level.
extern int hostPinLevel[64];
inline void pinMode(uint8_t, uint8_t) {}
inline void digitalWrite(uint8_t pin, uint8_t v) { hostPinLevel[pin] = v; }
inline void analogWrite(uint8_t pin, int v) { hostPinLevel[pin] = v; }
inline void delay(unsigned long) {}

void setup();
void loop();
#endif
