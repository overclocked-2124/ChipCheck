import json
from pathlib import Path

sources = [
    "https://www.microchip.com/bin/mchp/product-ds.ATmega328P.pdf",
    "https://docs.arduino.cc/hardware/nano/",
    "https://docs.arduino.cc/learn/hardware/nano-pcb-guide/",
]
# Model geometry is in interface coordinates only.
specs = [
    ("flash","Flash","Program storage","SPMCSR",225,75,150,62),
    ("cpu","AVR CPU / ALU","Instruction execution","SREG SP",394,75,166,112),
    ("reg","Register file","Working registers","R0–R31",578,75,115,52),
    ("sram","SRAM","Data memory","SP",578,141,115,46),
    ("eeprom","EEPROM","Persistent storage","EEAR EEDR EECR",225,147,150,40),
    ("bus","Internal data bus","CPU and peripheral access","",225,224,468,27),
    ("t0","Timer / Counter 0","OC0A / OC0B","TCCR0A TCCR0B TCNT0 OCR0A OCR0B",208,283,149,55),
    ("t1","Timer / Counter 1","OC1A / OC1B","TCCR1A TCCR1B TCNT1 OCR1A OCR1B",370,283,149,55),
    ("t2","Timer / Counter 2","OC2A / OC2B","TCCR2A TCCR2B TCNT2 OCR2A OCR2B",532,283,149,55),
    ("adc","ADC","10-bit converter","ADCSRA ADCSRB ADCL ADCH",208,356,149,56),
    ("mux","Analog multiplexer","ADC0–ADC7 selection","ADMUX",208,427,149,45),
    ("spi","SPI","Serial peripheral interface","SPCR SPSR SPDR",370,356,100,56),
    ("twi","TWI / I²C","Two-wire interface","TWBR TWCR TWSR TWDR TWAR TWAMR",481,356,100,56),
    ("uart","USART","Async serial on the classic Nano","UCSR0A UCSR0B UCSR0C UBRR0 UDR0",592,356,100,56),
    ("portb","GPIO Port B","D8–D13","PINB DDRB PORTB",370,427,100,45),
    ("portc","GPIO Port C","A0–A5","PINC DDRC PORTC",481,427,100,45),
    ("portd","GPIO Port D","D0–D7","PIND DDRD PORTD",592,427,100,45),
    ("clock","Clock","Oscillator and prescaling","CLKPR OSCCAL",112,75,95,62),
    ("irq","Interrupts","Interrupt vectors and masking","EIMSK EICRA PCICR PCMSK0 PCMSK1 PCMSK2",112,147,95,40),
    ("reset","Reset / Power","Power-on, brownout and reset","MCUSR MCURCR WDTCSR".replace("MCURCR","MCUCR"),112,199,95,52),
    ("logic","Firmware logic","Seeded condition in software","",713,75,105,78),
]
nodes = {k: dict(label=l, description=d, registers=r.split(), xywh=[x,y,w,h])
         for k,l,d,r,x,y,w,h in specs}
edges = [["bus", key, "register access"] for key in nodes if key not in ("bus","logic","cpu")]
edges += [["cpu","bus","data transfers"],["cpu","logic","runs firmware"],
          ["adc","mux","analog selection"],["cpu","irq","interrupt vector"],
          ["clock","cpu","clock supply"],["reset","cpu","reset supervision"]]
physical = "PD3 PD4 GND VCC GND VCC PB6 PB7 PD5 PD6 PD7 PB0 PB1 PB2 PB3 PB4 PB5 AVCC ADC6 AREF GND ADC7 PC0 PC1 PC2 PC3 PC4 PC5 PC6 PD0 PD1 PD2".split()
aliases = {f"PD{i}":f"D{i}" for i in range(8)} | {f"PB{i}":f"D{i+8}" for i in range(6)}
aliases |= {f"PC{i}":f"A{i}" for i in range(6)} | {"ADC6":"A6","ADC7":"A7","PC6":"RESET"}
pwm = {"D5":("t0","OC0B"),"D6":("t0","OC0A"),"D9":("t1","OC1A"),"D10":("t1","OC1B"),"D3":("t2","OC2B"),"D11":("t2","OC2A")}
pins = []
for number, signal in enumerate(physical, 1):
    alias = aliases.get(signal)
    functions = {}
    if alias and alias != "RESET":
        if signal.startswith("P"):
            functions["port"+signal[1].lower()] = "GPIO"
        if alias in pwm:
            timer, compare = pwm[alias]
            functions[timer] = compare
        if alias.startswith("A"):
            functions["mux"] = "ADC"+alias[1:]
        if alias in ("D10","D11","D12","D13"):
            functions["spi"] = dict(D10="SS", D11="MOSI", D12="MISO", D13="SCK")[alias]
        if alias in ("A4","A5"):
            functions["twi"] = "SDA" if alias == "A4" else "SCL"
        if alias in ("D0","D1"):
            functions["uart"] = "RXD" if alias == "D0" else "TXD"
    if number in (7,8):
        functions["clock"] = "XTAL1" if number == 7 else "XTAL2"
    if alias == "RESET" or signal in ("GND","VCC","AVCC"):
        functions["reset"] = signal
    if signal == "AREF":
        functions["adc"] = "reference"
    pins.append(dict(package=number, signal=signal, alias=alias, functions=functions, analog_only=alias in ("A6","A7")))
graph = dict(reference="Classic Nano · ATmega328P · 32-pin TQFP top view", sources=sources,
             blocks=nodes, links=edges, pins=pins)
Path(__file__).with_name("architecture.json").write_text(json.dumps(graph, indent=2, ensure_ascii=False), encoding="utf-8")
