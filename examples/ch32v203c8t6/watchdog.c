#include <stdint.h>

/* Register addresses and bits: WCH CH32FV2x_V3xRM (RCC, GPIO, USART, IWDG). */
#define RCC_APB2PCENR (*(volatile uint32_t *)0x40021018u)
#define GPIOA_CFGHR   (*(volatile uint32_t *)0x40010804u)
#define USART1_STATR  (*(volatile uint32_t *)0x40013800u)
#define USART1_DATAR  (*(volatile uint32_t *)0x40013804u)
#define USART1_BRR    (*(volatile uint32_t *)0x40013808u)
#define USART1_CTLR1  (*(volatile uint32_t *)0x4001380Cu)
#define IWDG_CTLR     (*(volatile uint32_t *)0x40003000u)
#define IWDG_PSCR     (*(volatile uint32_t *)0x40003004u)
#define IWDG_RLDR     (*(volatile uint32_t *)0x40003008u)

#define RCC_IOPAEN      (1u << 2)
#define RCC_USART1EN    (1u << 14)
#define USART_STATR_TC  (1u << 6)
#define USART_STATR_TXE (1u << 7)
#define USART_CTLR1_TE  (1u << 3)
#define USART_CTLR1_UE  (1u << 13)

static void uart_puts(const char *s) {
    while (*s) {
        while ((USART1_STATR & USART_STATR_TXE) == 0) {
        }
        USART1_DATAR = (uint8_t)*s++;
    }
    while ((USART1_STATR & USART_STATR_TC) == 0) {
    }
}

static void spin(uint32_t loops) {
    while (loops--) {
        __asm__ volatile("nop");
    }
}

void main(void) {
    RCC_APB2PCENR |= RCC_IOPAEN | RCC_USART1EN;
    GPIOA_CFGHR = (GPIOA_CFGHR & ~(0xFu << 4)) | (0xBu << 4);
    USART1_BRR = 0x0045u;
    USART1_CTLR1 = USART_CTLR1_UE | USART_CTLR1_TE;

    uart_puts("started\r\n");
    IWDG_CTLR = 0x5555u; /* unlock PSCR and RLDR */
    IWDG_PSCR = 0u;      /* LSI / 4: about 10 kHz */
    IWDG_RLDR = 20u;     /* about 2 ms */
    IWDG_CTLR = 0xCCCCu; /* start; only a reset stops it */

    /* Fed long past 2 ms, at the reset clock and at 144 MHz alike. */
    for (uint32_t i = 0; i < 1000u; i++) {
        IWDG_CTLR = 0xAAAAu;
        spin(500u);
    }
    uart_puts("fed\r\n");

    for (;;) { /* a hang: the watchdog has to restart the chip */
    }
}
