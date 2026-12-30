ENTRY(_start)
SECTIONS {
  .text 0x4037C000 : { *(.text) }
  .data 0x3FC80000 : { *(.data) }
  /DISCARD/ : { *(.riscv.attributes) *(.comment) *(.note*) }
}
