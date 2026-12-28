// Pure maths, shared by the firmware and the PC test. Times in us, readings in mV.
#pragma once
#include <math.h>
#include <stdint.h>
#define V_GAIN 918.5f     // mains volts per volt at V_SENSE (docs/voltage-sense-sim.py)
#define I_GAIN 0.0189f    // volts at I_SENSE per amp; falls as current rises (load enters at IP-)
typedef struct { float t, mv; } sample_t;
typedef struct { float v, i, p, vmean, imean; } meter_t;

static inline meter_t meter_calc(const sample_t *vs, const sample_t *is, int n)
{
    meter_t m = {0};
    float vv = 0, ii = 0, vi = 0;
    for (int k = 0; k < n; k++) { m.vmean += vs[k].mv / n; m.imean += is[k].mv / n; }
    for (int k = 0; k < n; k++) {
        float v = vs[k].mv - m.vmean, i = is[k].mv - m.imean;
        vv += v * v; ii += i * i;
    }
    // Real power: bring the current to the instant of each voltage sample (linear interpolation).
    for (int k = 1; k < n; k++) {
        float a = (vs[k].t - is[k-1].t) / (is[k].t - is[k-1].t);
        vi += (vs[k].mv - m.vmean) * (is[k-1].mv + a * (is[k].mv - is[k-1].mv) - m.imean);
    }
    m.v = sqrtf(vv / n) / 1000 * V_GAIN;
    m.i = sqrtf(ii / n) / 1000 / I_GAIN;
    m.p = -vi / (n - 1) / 1e6f * V_GAIN / I_GAIN;
    return m;
}
