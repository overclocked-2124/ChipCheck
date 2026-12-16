// Stub so `-D__AVR__` syntax checks of fault_rules.h work on the host.
#ifndef CHIPCHECK_STUB_PGMSPACE_H
#define CHIPCHECK_STUB_PGMSPACE_H
#include <stdint.h>
#define PSTR(s) (s)
#define pgm_read_byte(p) (*(const uint8_t *)(p))
#endif
