/**
 * One-Euro Filter (Casiez, Roussel, Vogel 2012)
 * Tuned for ultra-low-latency musical interaction:
 * steady when still, instant response when plucking.
 */
class LowPassFilter {
  private y = 0;
  private s = 0;
  private initialized = false;

  public filter(value: number, alpha: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.y = value;
      this.s = value;
      return value;
    }
    this.s = alpha * value + (1 - alpha) * this.s;
    this.y = value;
    return this.s;
  }

  public lastRaw(): number {
    return this.y;
  }

  public reset(): void {
    this.initialized = false;
  }
}

export class OneEuroFilter {
  private xFilter = new LowPassFilter();
  private dxFilter = new LowPassFilter();
  private lastTime = -1;

  constructor(
    private minCutoff = 4.6,
    private beta = 1.25,
    private dCutoff = 1.5
  ) {}

  private alpha(cutoff: number, dt: number): number {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(1e-4, dt));
  }

  public filter(value: number, timestampSec: number): number {
    if (this.lastTime < 0) {
      this.lastTime = timestampSec;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }
    const dt = Math.max(1 / 240, timestampSec - this.lastTime);
    this.lastTime = timestampSec;

    const dValue = (value - this.xFilter.lastRaw()) / dt;
    const edValue = this.dxFilter.filter(dValue, this.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.xFilter.filter(value, this.alpha(cutoff, dt));
  }

  public reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTime = -1;
  }
}

export class LandmarkSmoother {
  private filters: Array<[OneEuroFilter, OneEuroFilter, OneEuroFilter]> = [];

  constructor(numLandmarks = 21) {
    for (let i = 0; i < numLandmarks; i++) {
      this.filters.push([
        new OneEuroFilter(4.6, 1.25, 1.5),
        new OneEuroFilter(4.6, 1.25, 1.5),
        new OneEuroFilter(3.0, 0.5, 1.2),
      ]);
    }
  }

  public smooth(
    landmarks: Array<{ x: number; y: number; z: number }>,
    timestampSec: number
  ): Array<{ x: number; y: number; z: number }> {
    return landmarks.map((lm, i) => {
      const f = this.filters[i];
      if (!f) return lm;
      return {
        x: f[0].filter(lm.x, timestampSec),
        y: f[1].filter(lm.y, timestampSec),
        z: f[2].filter(lm.z, timestampSec),
      };
    });
  }

  public reset(): void {
    for (const [fx, fy, fz] of this.filters) {
      fx.reset();
      fy.reset();
      fz.reset();
    }
  }
}
