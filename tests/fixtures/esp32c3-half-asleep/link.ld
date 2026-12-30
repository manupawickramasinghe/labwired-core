ENTRY(_start)
SECTIONS {
  .text 0x4037C000 : { *(.text) }
  /DISCARD/ : { *(.riscv.attributes) *(.comment) *(.note*) }
}
