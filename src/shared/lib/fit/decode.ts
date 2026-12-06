// Decodes FIT bytes with Garmin's SDK, then normalises them (design D2). Used by both the
// import runner and the database rebuild, so both store the same data.
import { Decoder, Stream } from '@garmin/fitsdk';
import { normalise } from './normalise';
import type { DecodedMessages, DecodeResult } from './types';

/**
 * Decodes one file.
 *
 * Damaged when the bytes are not FIT, fail the CRC check, or the decoder reports any
 * error: the SDK still returns the messages it read before the error (TDR-005), so a
 * partial read is never stored as an activity.
 *
 * `homeTimeZone` is the profile's IANA zone, used only when the file has no local time.
 */
export function decode(bytes: Uint8Array, homeTimeZone: string): DecodeResult {
  const stream = Stream.fromByteArray(bytes);
  if (!Decoder.isFIT(stream)) {
    return { kind: 'damaged', reason: 'The file is not a FIT file.' };
  }
  const decoder = new Decoder(stream);
  if (!decoder.checkIntegrity()) {
    return {
      kind: 'damaged',
      reason: 'The file failed its integrity check: it is incomplete or corrupt.',
    };
  }
  const { messages, errors } = decoder.read();
  const [first] = errors;
  if (first !== undefined) {
    return { kind: 'damaged', reason: `The file could not be read: ${first.message}` };
  }
  // The SDK types declare enums as numbers and messages as closed interfaces, but the
  // decoder returns enum names as strings by default. The normaliser checks every value.
  return normalise(messages as unknown as DecodedMessages, homeTimeZone);
}
