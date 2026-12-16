// Host harness: compiles the REAL sketch translation unit against the shim,
// reads one serial line per stdin line, and prints the sketch's reply.
// Output per input line: <reply text, if any> then "<<END>>\n".
// With argument --led, a "#LED,<value>" line precedes each <<END>> showing the
// last level written to the sketch's output pin (default D10).
#include <Arduino.h>

HostSerial Serial;
int hostPinLevel[64];

#include "../../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino"

int main(int argc, char **argv) {
  bool showLed = argc > 1 && strcmp(argv[1], "--led") == 0;
  setup();
  Serial.tx.clear();
  char buf[4096];
  while (fgets(buf, sizeof(buf), stdin) != NULL) {
    size_t n = strlen(buf);
    // Keep the newline so the sketch sees exactly what the Pi sends; a line
    // that arrives with no trailing newline (EOF) is terminated here.
    for (size_t i = 0; i < n; ++i) Serial.rx.push_back(buf[i]);
    if (n == 0 || buf[n - 1] != '\n') Serial.rx.push_back('\n');
    loop();
    fputs(Serial.tx.c_str(), stdout);
    if (showLed) printf("#LED,%d\n", hostPinLevel[engine.pins.out]);
    fputs("<<END>>\n", stdout);
    Serial.tx.clear();
  }
  return 0;
}
