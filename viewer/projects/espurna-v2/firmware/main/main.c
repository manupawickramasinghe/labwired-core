// ESPurna-H v2.0 (ESP32-C3) simulator test firmware. Not product firmware.
#include <stdio.h>
#include "driver/gpio.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "meter.h"
#define RELAY 10
#define BUTTON 6
#define LED 7
#define CH_V ADC_CHANNEL_3   // GPIO3
#define CH_I ADC_CHANNEL_4   // GPIO4
#define PAIR_US 400          // 2.5 kHz on each channel
#define N 500                // 200 ms: 10 whole cycles at 50 Hz, 12 at 60 Hz
#define DEBOUNCE_US 10000

static adc_oneshot_unit_handle_t adc;
static adc_cali_handle_t cali;
static sample_t vs[N], is[N];
static bool relay, pressed;
static int64_t change_at;

static sample_t sample(adc_channel_t ch, int64_t at)
{
    while (esp_timer_get_time() < at) { }
    int raw = 0, mv = 0;
    int64_t t = esp_timer_get_time();
    ESP_ERROR_CHECK(adc_oneshot_read(adc, ch, &raw));
    if (cali) adc_cali_raw_to_voltage(cali, raw, &mv);
    // Whole millivolts are coarse for a small current, so keep the fraction when uncalibrated.
    return (sample_t){ .t = (float)(t % 100000000), .mv = cali ? mv : raw * 1050.0f / 4095 };
}

static void poll_button(void)
{
    int64_t now = esp_timer_get_time();
    bool down = gpio_get_level(BUTTON) == 0;
    if (down == pressed) { change_at = now; return; }
    if (now - change_at < DEBOUNCE_US) return;
    pressed = down;
    change_at = now;
    if (!down) return;
    relay = !relay;
    gpio_set_level(RELAY, relay);
    gpio_set_level(LED, relay);
}

void app_main(void)
{
    gpio_config_t out = { .pin_bit_mask = 1ULL << RELAY | 1ULL << LED, .mode = GPIO_MODE_OUTPUT };
    gpio_config_t in = { .pin_bit_mask = 1ULL << BUTTON, .mode = GPIO_MODE_INPUT };
    gpio_set_level(RELAY, 0);
    ESP_ERROR_CHECK(gpio_config(&out));
    ESP_ERROR_CHECK(gpio_config(&in));

    adc_oneshot_unit_init_cfg_t unit = { .unit_id = ADC_UNIT_1 };
    adc_oneshot_chan_cfg_t chan = { .atten = ADC_ATTEN_DB_2_5, .bitwidth = ADC_BITWIDTH_12 };
    ESP_ERROR_CHECK(adc_oneshot_new_unit(&unit, &adc));
    ESP_ERROR_CHECK(adc_oneshot_config_channel(adc, CH_V, &chan));
    ESP_ERROR_CHECK(adc_oneshot_config_channel(adc, CH_I, &chan));
    adc_cali_curve_fitting_config_t cc = { .unit_id = ADC_UNIT_1, .atten = ADC_ATTEN_DB_2_5, .bitwidth = ADC_BITWIDTH_12 };
    esp_err_t e = adc_cali_create_scheme_curve_fitting(&cc, &cali);
    if (e != ESP_OK) cali = NULL;
    printf("espurna-test adc=%s\n", cali ? "calibrated" : esp_err_to_name(e));

    for (;;) {
        bool r0 = relay;
        int64_t t0 = esp_timer_get_time() + 100;
        for (int k = 0; k < N; k++) {
            vs[k] = sample(CH_V, t0 + k * PAIR_US);
            is[k] = sample(CH_I, t0 + k * PAIR_US + PAIR_US / 2);
            poll_button();
        }
        meter_t m = meter_calc(vs, is, N);
        // rate and means are for checking the simulator; "*" marks a window the relay changed in
        printf("V=%.2f I=%.3f P=%.1f relay=%d%s vmean=%.1fmV imean=%.1fmV span=%.1fms t=%.3fs\n",
               m.v, m.i, m.p, relay, r0 == relay ? "" : "*", m.vmean, m.imean,
               (is[N-1].t - vs[0].t) / 1000, t0 / 1e6);
        vTaskDelay(1);
    }
}
