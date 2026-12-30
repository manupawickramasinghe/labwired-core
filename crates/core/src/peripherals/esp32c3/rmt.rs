// LabWired - Firmware Simulation Platform
// Copyright (C) 2026 Andrii Shylenko
// SPDX-License-Identifier: MIT

//! ESP32-C3 RMT, transmit side (WS2812 LEDs, `rgbLedWrite`, infrared).
//!
//! Two TX channels (0, 1) and two RX channels (2, 3) share four 48-word blocks
//! of symbol RAM at `+0x400`. The register layout is C3-specific (CONF0 @
//! 0x10/0x14, INT_RAW @ 0x38), not the S3 map. The C6 has the same block and
//! uses this model; only its interrupt source, its output signals and the
//! place of its clock settings differ ([`Esp32c3Rmt::for_esp32c6`]).
//! Registers: ESP-IDF v5.5 `soc/esp32c3/register/soc/rmt_reg.h`,
//! `hal/esp32c3/include/hal/rmt_ll.h`, `soc/esp32c3/include/soc/gpio_sig_map.h`.
//!
//! ## Transmitting
//!
//! `TX_START` plays the channel's symbols on its output wire, which the GPIO
//! matrix carries to the pad that `FUNCn_OUT_SEL` routes it to
//! ([`Peripheral::matrix_output_lines`]). Every level change has the cycle at
//! which it happens on silicon, whatever batch size the engine runs with.
//!
//! * A symbol is read from RAM when it starts, not at `TX_START`. With
//!   `MEM_TX_WRAP_EN` the channel starts over at the end of its window, so the
//!   driver can refill the half that was sent when `CHn_TX_THR_EVENT` says that
//!   `TX_LIM` symbols are out. That is how a strip of more than two LEDs works.
//! * A half-symbol of duration 0 is the end marker: `CHn_TX_END`, or the next
//!   round with `TX_CONTI_MODE` (`TX_LOOP_NUM` rounds give `CHn_TX_LOOP`).
//! * Running past the window without `MEM_TX_WRAP_EN` is `CHn_TX_ERR`.
//!
//! Without a cycle clock (a hand-built bus, or a build without the event
//! scheduler) there is no time to play in: `TX_START` completes at once and
//! the wire stays still.
//!
//! Not modelled: receiving, the carrier (the wire shows its envelope), and
//! `TX_SIM` (two channels that start together).

use crate::peripherals::pad_lines::PadLines;
use crate::{CycleClock, Peripheral, PeripheralTickResult, SimResult};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

/// ETS_RMT_INTR_SOURCE on ESP32-C3 (`soc/interrupts.h` / rmt.yaml).
pub const RMT_SOURCE_C3: u32 = 28;
/// `RMT_SIG_OUT0_IDX` in each chip's `gpio_sig_map.h`; channel 1 is the next.
const SIG_OUT0_C3: u32 = 51;
const SIG_OUT0_C6: u32 = 71;

const TX_CHANNELS: usize = 2;
const RMT_LINES: &[&str] = &["RMT_SIG_OUT0", "RMT_SIG_OUT1"];
/// Symbols in one block (`SOC_RMT_MEM_WORDS_PER_CHANNEL`), and in all four.
const BLOCK_WORDS: usize = 48;
const MEM_WORDS: usize = 4 * BLOCK_WORDS;
const RMTMEM: usize = 0x400;

// CHnCONF0 (TX).
const TX_START_BIT: u32 = 1 << 0;
const APB_MEM_RST: u32 = 1 << 2;
const TX_CONTI_MODE: u32 = 1 << 3;
const MEM_TX_WRAP_EN: u32 = 1 << 4;
const IDLE_OUT_LV: u32 = 1 << 5;
const IDLE_OUT_EN: u32 = 1 << 6;
const TX_STOP: u32 = 1 << 7;
/// Bits that hardware consumes: start, the pointer and FIFO resets, stop and
/// conf_update.
const TX_CONF0_WT_MASK: u32 = (1 << 0) | (1 << 1) | (1 << 2) | TX_STOP | (1 << 23) | (1 << 24);

// Word offsets of the registers this model acts on.
const CONF0: usize = 0x10;
const STATUS: usize = 0x28;
const INT_RAW: usize = 0x38;
const INT_ST: usize = 0x3C;
const INT_ENA: usize = 0x40;
const INT_CLR: usize = 0x44;
const TX_LIM: usize = 0x58;
const SYS_CONF: usize = 0x68;

// INT_RAW, bit of channel 0.
const TX_END: u32 = 1 << 0;
const TX_ERR: u32 = 1 << 4;
const TX_THR_EVENT: u32 = 1 << 8;
const TX_LOOP: u32 = 1 << 12;

/// Values after a reset (configs/peripherals/esp32c3/rmt.yaml, from the SVD).
const RESET: &[(usize, u32)] = &[
    (0x10, 0x0071_0200),
    (0x14, 0x0071_0200),
    (0x18, 0x30FF_FF02),
    (0x1C, 0x0000_01E8),
    (0x20, 0x30FF_FF02),
    (0x24, 0x0000_01E8),
    (0x48, 0x0040_0040),
    (0x4C, 0x0040_0040),
    (0x58, 0x80),
    (0x5C, 0x80),
    (0x60, 0x80),
    (0x64, 0x80),
    (SYS_CONF, 0x0500_0010),
];

/// Logic-tap state: pin N = TX channel N; each TX_START pulses high→low.
struct RmtTap {
    tap: crate::logic_capture::LogicTap,
    watched: Vec<(u8, u32)>,
}

impl std::fmt::Debug for RmtTap {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RmtTap")
            .field("watched", &self.watched)
            .finish_non_exhaustive()
    }
}

/// One transmission in progress.
#[derive(Debug)]
struct Playback {
    /// Cycle of `TX_START`, and the ticks of the channel's clock played since.
    /// Kept apart so that a clock that is no whole number of cycles per tick
    /// never drifts.
    started: u64,
    ticks: u64,
    /// CPU cycles per tick, as a fraction, latched at the start.
    cycles: u128,
    per_ticks: u128,
    /// The next half-symbol to put on the wire: word in the window, half.
    word: usize,
    second_half: bool,
    /// Symbols since the last threshold event.
    since_limit: u32,
    /// Continuous mode: rounds played, and the tick this one began at.
    rounds: u32,
    round_from: u64,
}

impl Playback {
    /// Cycle at which the next half-symbol starts.
    fn next_at(&self) -> u64 {
        self.started
            .saturating_add((u128::from(self.ticks) * self.cycles / self.per_ticks) as u64)
    }
}

#[derive(Debug)]
pub struct Esp32c3Rmt {
    source_id: u32,
    /// Matrix output signal of channel 0.
    sig_out0: u32,
    /// Registers 0x00..0xFF, one word each; INT_ST and STATUS are computed.
    regs: [u32; 0x40],
    /// RMTMEM, shared by the four channels.
    mem: Vec<u32>,
    /// Where the next CHnDATA write lands in each channel's window.
    fifo: [usize; 4],
    playback: [Option<Playback>; TX_CHANNELS],
    /// The channel outputs as wires.
    lines: Arc<PadLines>,
    clock: Option<CycleClock>,
    cpu_hz: u64,
    /// Cycle this model was last advanced to.
    synced: u64,
    /// The one event in flight: its cycle and its token.
    armed_for: Option<u64>,
    arm_seq: u32,
    /// C6: `PCR.RMT_SCLK_CONF`, which holds what the C3 has in SYS_CONF.
    clock_select: Option<Arc<AtomicU32>>,
    /// Count of TX_START pulses (rgbLedWrite / RMT TX). Matrix L2 oracle.
    tx_start_count: u32,
    /// Optional push-mode edges for watched TX channels.
    tap: Option<RmtTap>,
}

impl Esp32c3Rmt {
    crate::cycle_clock::scheduler_mode!();

    pub fn new(source_id: u32) -> Self {
        let mut rmt = Self {
            source_id,
            sig_out0: SIG_OUT0_C3,
            regs: [0; 0x40],
            mem: vec![0; MEM_WORDS],
            fifo: [0; 4],
            playback: [None, None],
            lines: Arc::new(PadLines::new(RMT_LINES, &[false; TX_CHANNELS])),
            clock: None,
            cpu_hz: 160_000_000,
            synced: 0,
            armed_for: None,
            arm_seq: 0,
            clock_select: None,
            tx_start_count: 0,
            tap: None,
        };
        rmt.reset_registers();
        rmt
    }

    pub fn new_default() -> Self {
        Self::new(RMT_SOURCE_C3)
    }

    /// The C6's block: the same registers, other matrix signals.
    pub fn for_esp32c6(source_id: u32) -> Self {
        Self {
            sig_out0: SIG_OUT0_C6,
            ..Self::new(source_id)
        }
    }

    fn reset_registers(&mut self) {
        self.regs = [0; 0x40];
        for &(offset, value) in RESET {
            self.regs[offset / 4] = value;
        }
    }

    /// Number of TX_START pulses observed (matrix / inspect oracle).
    pub fn tx_start_count(&self) -> u32 {
        self.tx_start_count
    }

    fn pulse_tx_edge(&self, ch: usize) {
        let Some(t) = &self.tap else {
            return;
        };
        let pin = ch as u8;
        for &(p, channel) in &t.watched {
            if p == pin {
                // High then low must land on *distinct* provisional cycles:
                // `LogicCapture::ingest_push` is same-cycle last-wins, so a
                // high→low pair stamped at one cycle collapses to a single
                // net level (and often only one matrix edge).
                t.tap.push(channel, true);
                t.tap.bump_clock();
                t.tap.push(channel, false);
            }
        }
    }

    fn reg(&self, offset: usize) -> u32 {
        self.regs[offset / 4]
    }

    fn conf0(&self, ch: usize) -> u32 {
        self.reg(CONF0 + 4 * ch)
    }

    fn int_st(&self) -> u32 {
        self.reg(INT_RAW) & self.reg(INT_ENA)
    }

    fn raise(&mut self, ch: usize, event: u32) {
        self.regs[INT_RAW / 4] |= event << ch;
    }

    fn now(&self) -> u64 {
        self.clock
            .as_ref()
            .map_or(self.synced, |c| c.now().max(self.synced))
    }

    /// First word and length of a channel's window. `MEM_SIZE` borrows the
    /// blocks after its own, up to the end of the RAM.
    fn window(&self, ch: usize) -> (usize, usize) {
        let first = ch * BLOCK_WORDS;
        let blocks = if ch < TX_CHANNELS {
            (self.conf0(ch) >> 16) & 0x7
        } else {
            (self.reg(0x18 + 8 * (ch - TX_CHANNELS)) >> 23) & 0x7
        };
        let words = blocks.max(1) as usize * BLOCK_WORDS;
        (first, words.min(MEM_WORDS - first))
    }

    /// CPU cycles per tick of a channel, as (cycles, ticks). `None` while no
    /// source clock is selected: the channel stands still, as on silicon.
    fn tick_rate(&self, ch: usize) -> Option<(u128, u128)> {
        // rmt_sclk = source / (1 + NUM + A / B), then DIV_CNT with 0 = 256.
        let (sel, num, a, b) = match &self.clock_select {
            Some(cell) => {
                let v = cell.load(Ordering::Relaxed);
                ((v >> 20) & 0x3, (v >> 12) & 0xFF, v & 0x3F, (v >> 6) & 0x3F)
            }
            None => {
                let v = self.reg(SYS_CONF);
                (
                    (v >> 24) & 0x3,
                    (v >> 4) & 0xFF,
                    (v >> 12) & 0x3F,
                    (v >> 18) & 0x3F,
                )
            }
        };
        let source_hz: u128 = match sel {
            1 => 80_000_000,
            2 => 17_500_000,
            3 => 40_000_000,
            _ => return None,
        };
        let (a, b) = if b == 0 { (0, 1) } else { (a, b) };
        let divider = match (self.conf0(ch) >> 8) & 0xFF {
            0 => 256,
            d => u128::from(d),
        };
        let cycles = u128::from(self.cpu_hz)
            * divider
            * (u128::from(b) * u128::from(1 + num) + u128::from(a));
        Some((cycles, source_hz * u128::from(b)))
    }

    fn start(&mut self, ch: usize) {
        self.tx_start_count = self.tx_start_count.saturating_add(1);
        self.pulse_tx_edge(ch);
        if !self.scheduler_mode() {
            self.raise(ch, TX_END);
            return;
        }
        if self.playback[ch].is_some() {
            return;
        }
        let Some((cycles, per_ticks)) = self.tick_rate(ch) else {
            return;
        };
        self.playback[ch] = Some(Playback {
            started: self.now(),
            ticks: 0,
            cycles,
            per_ticks,
            word: 0,
            second_half: false,
            since_limit: 0,
            rounds: 0,
            round_from: 0,
        });
        self.advance(ch, self.now());
    }

    fn finish(&mut self, ch: usize, at: u64, event: u32) {
        self.playback[ch] = None;
        if event != 0 {
            self.raise(ch, event);
        }
        if self.conf0(ch) & IDLE_OUT_EN != 0 {
            self.lines
                .set_line_at(ch, self.conf0(ch) & IDLE_OUT_LV != 0, at);
        }
    }

    /// Play channel `ch` up to and including cycle `now`.
    fn advance(&mut self, ch: usize, now: u64) {
        let (first, words) = self.window(ch);
        while let Some(at) = self.playback[ch].as_ref().map(Playback::next_at) {
            if at > now {
                return;
            }
            let conf0 = self.conf0(ch);
            let limits = self.reg(TX_LIM + 4 * ch);
            let Some(play) = self.playback[ch].as_mut() else {
                return;
            };
            let mut events = 0;
            if !play.second_half {
                let limit = limits & 0x1FF;
                if limit != 0 && play.since_limit >= limit {
                    play.since_limit = 0;
                    events |= TX_THR_EVENT;
                }
                if play.word >= words {
                    if conf0 & MEM_TX_WRAP_EN == 0 {
                        self.raise(ch, events);
                        self.finish(ch, at, TX_ERR);
                        return;
                    }
                    play.word = 0;
                }
            }
            let symbol = self.mem[first + play.word];
            let half = if play.second_half {
                symbol >> 16
            } else {
                symbol
            };
            let duration = u64::from(half & 0x7FFF);
            if duration == 0 {
                // The end marker. A round that took no time would never end.
                let again = conf0 & TX_CONTI_MODE != 0 && play.ticks > play.round_from;
                if !again {
                    self.raise(ch, events);
                    self.finish(ch, at, TX_END);
                    return;
                }
                play.word = 0;
                play.second_half = false;
                play.rounds += 1;
                play.round_from = play.ticks;
                let rounds = (limits >> 9) & 0x3FF;
                if limits & (1 << 19) != 0 && play.rounds >= rounds {
                    play.rounds = 0;
                    events |= TX_LOOP;
                }
                self.raise(ch, events);
                continue;
            }
            play.ticks += duration;
            if play.second_half {
                play.word += 1;
                play.since_limit += 1;
            }
            play.second_half = !play.second_half;
            self.raise(ch, events);
            self.lines.set_line_at(ch, half & 0x8000 != 0, at);
        }
    }

    fn advance_to(&mut self, now: u64) {
        self.synced = self.synced.max(now);
        for ch in 0..TX_CHANNELS {
            self.advance(ch, self.synced);
        }
    }

    fn next_edge(&self) -> Option<u64> {
        self.playback.iter().flatten().map(Playback::next_at).min()
    }

    fn write_conf0(&mut self, ch: usize, value: u32) {
        self.regs[CONF0 / 4 + ch] = value & !TX_CONF0_WT_MASK;
        if value & APB_MEM_RST != 0 {
            self.fifo[ch] = 0;
        }
        if value & TX_STOP != 0 && self.playback[ch].is_some() {
            self.finish(ch, self.now(), 0);
        }
        if value & TX_START_BIT != 0 {
            self.start(ch);
        } else if self.playback[ch].is_none() && value & IDLE_OUT_EN != 0 {
            self.lines
                .set_line_at(ch, value & IDLE_OUT_LV != 0, self.now());
        }
    }
}

impl Peripheral for Esp32c3Rmt {
    /// Scheduler-driven: the next level change of a running channel is the one
    /// event in flight, and the interrupt level is published through
    /// [`Self::matrix_irq_sources_into`], which the bus re-derives at the MMIO
    /// write choke, after every event and at every matrix aggregation.
    ///
    /// Declared unconditionally, because the level export alone needs it:
    /// `SystemBus::poll_scheduler_matrix_sources` only polls `uses_scheduler()`
    /// models. Without it neither delivery channel reaches the CPU on the
    /// shipped (walk-deleted) C3 bus, and `rgbLedWrite`'s
    /// `rmtWrite(.., RMT_WAIT_FOR_EVER)` blocks forever on the semaphore its
    /// ISR gives. It also keeps the walk deleted, so every shipped C3 lab keeps
    /// its peripheral-tick batching.
    ///
    /// `needs_legacy_walk()` is deliberately left at its conservative default
    /// (`true`): the walk-deletion derivation is already satisfied by
    /// `uses_scheduler()`, and `tick()` below does emit `explicit_irqs`.
    fn uses_scheduler(&self) -> bool {
        true
    }

    fn sync_to(&mut self, now_cycle: u64) {
        if self.scheduler_mode() {
            self.advance_to(now_cycle);
        }
    }

    fn attach_cycle_clock(&mut self, clock: CycleClock) {
        self.synced = clock.now();
        self.clock = Some(clock);
    }

    fn attach_cpu_hz(&mut self, hz: u64) {
        if hz != 0 {
            self.cpu_hz = hz;
        }
    }

    /// The C6 wiring (`config.clock_select: { controller: pcr, reg:
    /// RMT_SCLK_CONF }`).
    fn attach_clock_select_cell(&mut self, cell: Arc<AtomicU32>) -> bool {
        self.clock_select = Some(cell);
        true
    }

    fn matrix_output_lines(&mut self) -> Option<(u32, Arc<PadLines>)> {
        Some((self.sig_out0, self.lines.clone()))
    }

    fn line_names(&self) -> &'static [&'static str] {
        RMT_LINES
    }

    fn wire_lines(&self) -> Option<&PadLines> {
        Some(&self.lines)
    }

    /// Arm the next level change. This runs after every register write (the
    /// driver fills RMTMEM while a channel sends), so a new event is only made
    /// when its cycle moved; the old one then dies by its token. The bus fires
    /// it at `now + 1 + delay`.
    fn take_scheduled_events(&mut self) -> Vec<(u64, u32)> {
        if !self.scheduler_mode() {
            return Vec::new();
        }
        let target = self.next_edge();
        if target == self.armed_for {
            return Vec::new();
        }
        self.armed_for = target;
        self.arm_seq = self.arm_seq.wrapping_add(1);
        target
            .map(|at| {
                (
                    at.saturating_sub(self.now()).saturating_sub(1),
                    self.arm_seq,
                )
            })
            .into_iter()
            .collect()
    }

    fn on_event(
        &mut self,
        event_token: u32,
        sched: &mut crate::sched::EventScheduler,
        _bus: &mut dyn crate::Bus,
    ) -> crate::sched::EventResult {
        if !self.scheduler_mode() || event_token != self.arm_seq {
            return crate::sched::EventResult::default();
        }
        self.advance_to(sched.now());
        self.armed_for = self.next_edge();
        crate::sched::EventResult {
            reschedule_delay: self
                .armed_for
                .map(|at| at.saturating_sub(sched.now()).max(1)),
            ..Default::default()
        }
    }

    /// The transmission ends where it is and the block returns to its reset
    /// values.
    fn on_supply_lost(&mut self) {
        let now = self.now();
        self.playback = [None, None];
        self.armed_for = None;
        self.arm_seq = self.arm_seq.wrapping_add(1);
        self.fifo = [0; 4];
        self.reset_registers();
        for ch in 0..TX_CHANNELS {
            self.lines.set_line_at(ch, false, now);
        }
    }

    fn read_u32(&self, offset: u64) -> SimResult<u32> {
        let off = (offset & !3) as usize;
        Ok(match off {
            // The FIFO port reads the word its write pointer stands on.
            0x00..=0x0C => {
                let ch = off / 4;
                self.mem[self.window(ch).0 + self.fifo[ch]]
            }
            // MEM_RADDR_EX: the word a sending channel is at.
            STATUS | 0x2C => {
                let ch = (off - STATUS) / 4;
                self.playback[ch]
                    .as_ref()
                    .map_or(0, |play| (self.window(ch).0 + play.word) as u32 & 0x1FF)
            }
            INT_ST => self.int_st(),
            INT_CLR => 0,
            o if o < 0x100 => self.reg(o),
            o if o >= RMTMEM => self.mem.get((o - RMTMEM) / 4).copied().unwrap_or(0),
            _ => {
                crate::census_reg!("esp32c3.rmt:Esp32c3Rmt", off, "read");
                0
            }
        })
    }

    fn write_u32(&mut self, offset: u64, value: u32) -> SimResult<()> {
        let off = (offset & !3) as usize;
        match off {
            0x00..=0x0C => {
                let ch = off / 4;
                let (first, words) = self.window(ch);
                self.mem[first + self.fifo[ch]] = value;
                self.fifo[ch] = (self.fifo[ch] + 1) % words;
            }
            CONF0 => self.write_conf0(0, value),
            0x14 => self.write_conf0(1, value),
            // Read-only: the status words, INT_RAW (only hardware sets it) and
            // INT_ST.
            0x28..=0x34 | INT_RAW | INT_ST => {}
            INT_CLR => self.regs[INT_RAW / 4] &= !value,
            o if o < 0x100 => self.regs[o / 4] = value,
            o if o >= RMTMEM => {
                if let Some(word) = self.mem.get_mut((o - RMTMEM) / 4) {
                    *word = value;
                }
            }
            _ => {
                crate::census_reg!("esp32c3.rmt:Esp32c3Rmt", off, "write");
            }
        }
        Ok(())
    }

    fn read(&self, offset: u64) -> SimResult<u8> {
        let w = self.read_u32(offset & !3)?;
        Ok(((w >> ((offset & 3) * 8)) & 0xFF) as u8)
    }

    fn write(&mut self, offset: u64, value: u8) -> SimResult<()> {
        let aligned = offset & !3;
        let mut w = self.read_u32(aligned)?;
        let shift = (offset & 3) * 8;
        w = (w & !(0xFFu32 << shift)) | ((value as u32) << shift);
        self.write_u32(aligned, w)
    }

    /// Legacy-walk / hardware-oracle path only.
    ///
    /// Under `event-scheduler` the walk skips this model (`uses_scheduler`) and
    /// the level below is the delivery path. Without the feature the walk still
    /// runs and this keeps the pre-migration behaviour byte-identical.
    fn tick(&mut self) -> PeripheralTickResult {
        if self.int_st() != 0 {
            PeripheralTickResult {
                explicit_irqs: Some(vec![self.source_id]),
                ..PeripheralTickResult::default()
            }
        } else {
            PeripheralTickResult::default()
        }
    }

    /// The live `CHn_TX_END` level, re-derived by the bus.
    ///
    /// Push form (`_into`) rather than the returning `matrix_irq_sources`:
    /// `SystemBus::poll_scheduler_matrix_sources` fills ONE retained scratch
    /// buffer through this method, so an RMT sitting on a walk-deleted C3 bus
    /// costs no allocation per poll. Level semantics — the bitmap is rebuilt
    /// from scratch each poll, so `INT_CLR` de-asserts the routed line at the
    /// acknowledging write instead of latching it into an ISR storm.
    fn matrix_irq_sources_into(&self, out: &mut Vec<u32>) {
        if self.int_st() != 0 {
            out.push(self.source_id);
        }
    }

    fn as_any(&self) -> Option<&dyn std::any::Any> {
        Some(self)
    }

    fn as_any_mut(&mut self) -> Option<&mut dyn std::any::Any> {
        Some(self)
    }

    fn inspect(
        &self,
        base: u64,
        name: &str,
        opts: &crate::inspect::InspectOpts,
    ) -> crate::inspect::PeripheralInspect {
        let mut view = crate::inspect::default_inspect(self, base, name, opts);
        view.kind = "rmt".into();
        view.artifacts.push(crate::inspect::Artifact {
            kind: "rmt_tx".into(),
            id: "tx_start".into(),
            meta: serde_json::json!({ "count": self.tx_start_count }),
            bytes: None,
        });
        view
    }

    fn install_logic_tap(
        &mut self,
        tap: &crate::logic_capture::LogicTap,
        watched: &[(u8, u32)],
    ) -> bool {
        // pin = TX channel index (0..1). Used by matrix `led_watch: rmt:0`.
        if watched.is_empty() {
            self.tap = None;
        } else {
            self.tap = Some(RmtTap {
                tap: tap.clone(),
                watched: watched.to_vec(),
            });
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logic_capture::LogicTap;
    use crate::Peripheral;

    #[test]
    fn logic_tap_sees_tx_start_pulse() {
        let mut rmt = Esp32c3Rmt::new_default();
        let tap = LogicTap::new();
        assert!(rmt.install_logic_tap(&tap, &[(0, 0)]));
        tap.set_armed(true);
        // CH0 CONF0 TX_START
        rmt.write_u32(0x10, TX_START_BIT).unwrap();
        assert_eq!(rmt.tx_start_count(), 1);
        let events = tap.take_events();
        assert!(
            events.len() >= 2,
            "expected high→low TX pulse edges, got {:?}",
            events
        );
        assert!(events[0].value);
        assert!(!events[1].value);
    }

    /// Every edge the channel's wire makes, with its cycle.
    #[derive(Debug, Default)]
    struct Edges(std::sync::Mutex<Vec<(u64, bool)>>);

    impl crate::peripherals::pad_lines::LineListener for Edges {
        fn line_edge(&self, _line: usize, level: bool, at: Option<u64>) {
            self.0.lock().unwrap().push((at.unwrap(), level));
        }
    }

    /// 10 MHz ticks on a 160 MHz core: 16 cycles a tick, as Arduino sets it.
    const RUN: u32 = (8 << 8) | (1 << 16);
    const TICK: u64 = 16;

    fn symbol(high: u32, low: u32) -> u32 {
        high | 1 << 15 | low << 16
    }

    fn clocked() -> (Esp32c3Rmt, CycleClock, Arc<Edges>) {
        let mut rmt = Esp32c3Rmt::new_default();
        let clock = CycleClock::default();
        rmt.attach_cycle_clock(clock.clone());
        rmt.write_u32(SYS_CONF as u64, 1 << 24).unwrap();
        let edges = Arc::new(Edges::default());
        let listener: Arc<dyn crate::peripherals::pad_lines::LineListener> = edges.clone();
        rmt.lines.add_listener(0, &listener);
        (rmt, clock, edges)
    }

    fn at(rmt: &mut Esp32c3Rmt, clock: &CycleClock, cycle: u64) -> u32 {
        clock.publish(cycle);
        rmt.sync_to(cycle);
        rmt.reg(INT_RAW)
    }

    #[test]
    fn settings_can_be_cleared_again() {
        let mut rmt = Esp32c3Rmt::new_default();
        rmt.write_u32(0x10, 0xFF << 8).unwrap();
        rmt.write_u32(0x10, 8 << 8).unwrap();
        assert_eq!(rmt.read_u32(0x10).unwrap(), 8 << 8, "not ORed together");
    }

    #[cfg(feature = "event-scheduler")]
    #[test]
    fn edges_have_the_cycle_of_silicon_in_any_step() {
        // One coarse step or one cycle at a time: the same waveform.
        let run = |step: u64| {
            let (mut rmt, clock, edges) = clocked();
            rmt.write_u32(0x400, symbol(3, 9)).unwrap();
            rmt.write_u32(0x404, symbol(9, 3)).unwrap();
            at(&mut rmt, &clock, 1_000);
            rmt.write_u32(0x10, RUN | TX_START_BIT).unwrap();
            let mut now = 1_000;
            while now < 1_000 + 24 * TICK {
                assert_eq!(rmt.reg(INT_RAW) & TX_END, 0, "still sending at {now}");
                now = (now + step).min(1_000 + 24 * TICK);
                at(&mut rmt, &clock, now);
            }
            assert_eq!(rmt.reg(INT_RAW), TX_END);
            let seen = edges.0.lock().unwrap().clone();
            seen
        };
        let expected = vec![
            (1_000, true),
            (1_000 + 3 * TICK, false),
            (1_000 + 12 * TICK, true),
            (1_000 + 21 * TICK, false),
        ];
        assert_eq!(run(1), expected);
        assert_eq!(run(512), expected);
    }

    #[cfg(feature = "event-scheduler")]
    #[test]
    fn a_long_transfer_is_read_as_it_plays_and_asks_for_more() {
        let (mut rmt, clock, edges) = clocked();
        rmt.write_u32(TX_LIM as u64, 24).unwrap();
        for i in 0..48 {
            rmt.write_u32(0x400 + 4 * i, symbol(1, 1)).unwrap();
        }
        rmt.write_u32(0x10, RUN | MEM_TX_WRAP_EN | TX_START_BIT)
            .unwrap();
        let half = 24 * 2 * TICK;
        assert_eq!(at(&mut rmt, &clock, half - 1), 0);
        assert_eq!(at(&mut rmt, &clock, half), TX_THR_EVENT);
        // The driver refills the half that is out: two more symbols, the end.
        rmt.write_u32(INT_CLR as u64, TX_THR_EVENT).unwrap();
        rmt.write_u32(0x400, symbol(5, 1)).unwrap();
        rmt.write_u32(0x404, symbol(6, 1)).unwrap();
        rmt.write_u32(0x408, 0).unwrap();
        let end = 2 * half + 13 * TICK;
        assert_eq!(at(&mut rmt, &clock, end - 1), TX_THR_EVENT);
        assert_eq!(at(&mut rmt, &clock, end), TX_THR_EVENT | TX_END);
        assert_eq!(edges.0.lock().unwrap().len(), 2 * 50);
    }

    #[cfg(feature = "event-scheduler")]
    #[test]
    fn running_out_of_symbols_without_wrap_is_an_error() {
        let (mut rmt, clock, _) = clocked();
        for i in 0..48 {
            rmt.write_u32(0x400 + 4 * i, symbol(1, 1)).unwrap();
        }
        rmt.write_u32(0x10, RUN | TX_START_BIT).unwrap();
        assert_eq!(at(&mut rmt, &clock, 1_000_000), TX_ERR);
        assert_eq!(rmt.next_edge(), None);
    }

    #[cfg(feature = "event-scheduler")]
    #[test]
    fn continuous_mode_counts_rounds_until_it_is_stopped() {
        let (mut rmt, clock, _) = clocked();
        rmt.write_u32(0x400, symbol(5, 5)).unwrap();
        rmt.write_u32(TX_LIM as u64, 1 << 19 | 3 << 9).unwrap();
        rmt.write_u32(0x10, RUN | TX_CONTI_MODE | TX_START_BIT)
            .unwrap();
        assert_eq!(at(&mut rmt, &clock, 30 * TICK - 1), 0);
        assert_eq!(at(&mut rmt, &clock, 30 * TICK), TX_LOOP);
        rmt.write_u32(0x10, RUN | IDLE_OUT_EN | TX_STOP).unwrap();
        assert_eq!(rmt.next_edge(), None);
        assert!(!rmt.lines.level(0), "at the idle level");
        assert_eq!(rmt.reg(INT_RAW) & TX_END, 0, "a stop is no end");
        // Nothing but an end marker takes no time: it ends, it does not hang.
        rmt.write_u32(0x400, 0).unwrap();
        rmt.write_u32(0x10, RUN | TX_CONTI_MODE | TX_START_BIT)
            .unwrap();
        assert_eq!(rmt.reg(INT_RAW) & TX_END, TX_END);
    }

    #[cfg(feature = "event-scheduler")]
    #[test]
    fn filling_the_memory_does_not_queue_events() {
        let (mut rmt, _, _) = clocked();
        rmt.write_u32(0x400, symbol(5, 5)).unwrap();
        rmt.write_u32(0x10, RUN | TX_START_BIT).unwrap();
        // The first edge is out, the next one is 5 ticks away.
        let events = rmt.take_scheduled_events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].0, 5 * TICK - 1);
        rmt.write_u32(0x408, symbol(5, 5)).unwrap();
        assert!(rmt.take_scheduled_events().is_empty());
    }

    #[test]
    fn the_clock_settings_of_both_chips() {
        // C3: SYS_CONF, XTAL 40 MHz / (1 + 1 + 1/2), DIV_CNT 0 = 256.
        let mut c3 = Esp32c3Rmt::new_default();
        c3.write_u32(SYS_CONF as u64, 3 << 24 | 1 << 4 | 1 << 12 | 2 << 18)
            .unwrap();
        c3.write_u32(0x10, 0).unwrap();
        let (cycles, ticks) = c3.tick_rate(0).unwrap();
        assert_eq!(cycles / ticks, 160 / 16 * 256);
        c3.write_u32(SYS_CONF as u64, 0).unwrap();
        assert!(c3.tick_rate(0).is_none(), "no source, no ticks");
        // C6: PCR.RMT_SCLK_CONF, PLL 80 MHz / 1, whatever SYS_CONF says.
        let mut c6 = Esp32c3Rmt::for_esp32c6(49);
        c6.attach_clock_select_cell(Arc::new(AtomicU32::new(1 << 22 | 1 << 20)));
        c6.write_u32(0x10, 8 << 8).unwrap();
        let (cycles, ticks) = c6.tick_rate(0).unwrap();
        assert_eq!(cycles / ticks, 16);
    }
}
