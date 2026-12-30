// A rainbow that runs along eight WS2812 LEDs on GPIO8 of an ESP32-C3.
// Only Arduino's own functions: rmtWrite() sends the bits with the chip's RMT unit.
const int PIN = 8;
const int LEDS = 8;
rmt_data_t bits[LEDS * 24];

// One LED: green, red, blue, the highest bit first. A 0 is 0.4 us high, a 1 is 0.8 us.
void setLed(int led, uint8_t red, uint8_t green, uint8_t blue) {
  uint32_t colour = (uint32_t)green << 16 | (uint32_t)red << 8 | blue;
  for (int i = 0; i < 24; i++) {
    bool one = colour >> (23 - i) & 1;
    rmt_data_t &bit = bits[led * 24 + i];
    bit.level0 = 1;
    bit.duration0 = one ? 8 : 4;
    bit.level1 = 0;
    bit.duration1 = one ? 4 : 8;
  }
}

void show() {
  rmtWrite(PIN, bits, LEDS * 24, RMT_WAIT_FOR_EVER);
  delayMicroseconds(300);  // the pause that tells the LEDs to light up
}

// 0 to 255: red, yellow, green, light blue, blue, pink, and red again
void setRainbow(int led, uint8_t place, uint8_t light) {
  uint8_t up = (place % 85) * 3 * light / 255, down = light - up;
  if (place < 85) setLed(led, down, up, 0);
  else if (place < 170) setLed(led, 0, down, up);
  else setLed(led, up, 0, down);
}

void setup() {
  Serial.begin(115200);
  bool ready = rmtInit(PIN, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000);  // 0.1 us per step
  Serial.println(ready ? "RMT READY" : "RMT FAILED");
  // first a picture that is easy to check: red, green, blue, white, and the same at a quarter of the light
  for (int i = 0; i < LEDS; i++) {
    uint8_t light = i < 4 ? 255 : 64;
    int c = i % 4;
    setLed(i, c == 0 || c == 3 ? light : 0, c == 1 || c == 3 ? light : 0, c == 2 || c == 3 ? light : 0);
  }
  show();
  Serial.println("PICTURE SENT");
  delay(500);
  Serial.println("RAINBOW");
}

void loop() {
  static uint8_t start = 0;
  for (int i = 0; i < LEDS; i++) setRainbow(i, start + i * 256 / LEDS, 160);
  show();
  start += 4;
  delay(20);
}
