# Hardware sources

- [Microchip ATmega328P datasheet](https://www.microchip.com/bin/mchp/product-ds.ATmega328P.pdf). Pin configuration, alternate functions, register map, memories and peripheral chapters. Package numbers use the 32-pin TQFP top view, not Arduino digital pin numbers.
- [Arduino Nano documentation and board pinout](https://docs.arduino.cc/hardware/nano/). Classic board aliases and PWM markings.
- [Arduino Nano family hardware guide](https://docs.arduino.cc/learn/hardware/nano-pcb-guide/). MCU differences across Nano variants.
- [ChipCheck Nano firmware](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino). Serial commands, digital result output, PWM or threshold stimulus and the synthetic fault rule. The sketch performs no ADC, SPI or TWI acquisition.
- [ChipCheck API implementation](../backend/app.py) and [campaign records](../backend/campaign_manager.py). Campaign and result schemas and connection status.
