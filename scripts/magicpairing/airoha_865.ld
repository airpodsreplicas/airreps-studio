MEMORY {
    MP_FLASH (rx) : ORIGIN = 0x0822F300, LENGTH = 0x1F80 /* 8,064 bytes over stock code: tail of AT+EAUDIO (0x0822F0E0), AT+EVIB, AT+ENVDM and helpers,
                                                     first 0x18 bytes of the SYSDEAMON type-2 handler (0x08231268). The builder
                                                     points every stock reference into this range (ATCI slots for AT+ENVDM, AT+EAUDIO,
                                                     AT+EVIB; the bl at 0x081E59B8) at mp_atci_stub. */
}

SECTIONS {
    .text 0x0822F300 : {
        *(.text*)
        *(.rodata*)
        . = ALIGN(4);
        *(.mp_tail.v)       /* item V: placed after everything else, so dropping V moves no other module byte */
        *(.mp_tail.s)       /* item S: after V, so dropping S moves nothing and S never moves V */
        *(.mp_tail*)
        . = ALIGN(4);
    } > MP_FLASH

    /DISCARD/ : {
        *(.ARM.exidx*)
        *(.ARM.attributes*)
        *(.comment*)
        *(.note*)
    }
}
