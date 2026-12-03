/** Byte-exact mask packing. Avoid millions of array-like callbacks per portrait frame. */
export function alphaChannel(pixels) {
  const alpha = new Uint8Array(pixels.length / 4);
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) alpha[i] = pixels[p];
  return alpha;
}

export function packChannels(length, channels) {
  const data = new Uint8Array(length * 4);
  // Missing channels are already zero; only visit channels that actually exist.
  for (let c = 0; c < Math.min(4, channels.length); c++) {
    const channel = channels[c];
    if (!channel) continue;
    for (let i = 0, p = c; i < Math.min(length, channel.length); i++, p += 4) data[p] = channel[i];
  }
  return data;
}
