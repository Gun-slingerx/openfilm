/** A bounded FIFO between completed screenshots and the encoder. Never advances the page during a screenshot. */
export class FramePipeline {
  constructor(consume, { capacity = 2, signal } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 3) throw new Error('frame pipeline capacity must be 1–3');
    this.consume = consume;
    this.capacity = capacity;
    this.signal = signal;
    this.pending = [];
    this.tail = Promise.resolve();
    this.error = null;
    this.bytes = 0;
    this.peakFrames = 0;
    this.peakBytes = 0;
  }
  check() {
    this.signal?.throwIfAborted();
    if (this.error) throw this.error;
  }
  /** Reserve room before capturing another frame (one producer only). */
  async ready() {
    this.check();
    if (this.pending.length >= this.capacity) await this.pending[0];
    this.check();
  }
  push(value, bytes = 0) {
    this.check();
    if (this.pending.length >= this.capacity) throw new Error('frame pipeline is full');
    this.bytes += bytes;
    const done = this.tail.then(async () => {
      this.check();
      await this.consume(value);
    }).catch(error => { this.error ??= error; }).finally(() => {
      this.bytes -= bytes;
      this.pending.shift();
    });
    this.pending.push(done);
    this.peakFrames = Math.max(this.peakFrames, this.pending.length);
    this.peakBytes = Math.max(this.peakBytes, this.bytes);
    this.tail = done;
  }
  async drain() {
    await this.tail;
    this.check();
  }
}
