// Position Ids are UUIDs version 7: 48 bits of time, then a counter and random bits.

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Whether the text is a UUID version 7 in its usual lower-case form. */
export const isUuidV7 = (text: string): boolean => UUID_V7.test(text);

/**
 * Returns a function that makes UUIDs version 7. Ids made by one source sort in
 * the order they were made, also when several are made within one millisecond.
 */
export function uuidV7Source(now: () => number = Date.now): () => string {
  let lastMs = -1;
  let counter = 0;

  return () => {
    const random = crypto.getRandomValues(new Uint8Array(10));
    let ms = Math.floor(now());
    if (ms > lastMs) {
      // Start in the lower half of the 12 counter bits, to leave room to count up.
      counter = ((random[8]! << 8) | random[9]!) & 0x7ff;
    } else {
      ms = lastMs;
      counter += 1;
      if (counter > 0xfff) {
        ms += 1;
        counter = 0;
      }
    }
    lastMs = ms;

    const bytes = new Uint8Array(16);
    let time = ms;
    for (let i = 5; i >= 0; i--) {
      bytes[i] = time % 256;
      time = Math.floor(time / 256);
    }
    bytes[6] = 0x70 | (counter >> 8);
    bytes[7] = counter & 0xff;
    bytes.set(random.subarray(0, 8), 8);
    bytes[8] = 0x80 | (bytes[8]! & 0x3f);

    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}
