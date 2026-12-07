//! The stored form of [`Streams`]: JSON column arrays, deflate-compressed (ADR-004).
//!
//! Import (`save_activity`), rebuild (`insert_rebuilt`) and the series query all use
//! these two functions, so the format lives in one place. A format change raises
//! [`super::SCHEMA_VERSION`].

use std::io::Read;

use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;

use crate::Result;
use crate::domain::Streams;

/// Encodes streams for `streams.data`: JSON, then raw deflate.
///
/// # Errors
/// [`crate::Error::InvalidInput`] when the columns differ in length;
/// [`crate::Error::Json`] or [`crate::Error::Io`] when encoding fails.
pub fn encode_streams(streams: &Streams) -> Result<Vec<u8>> {
    streams.check_lengths()?;
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    serde_json::to_writer(&mut encoder, streams)?;
    Ok(encoder.finish()?)
}

/// Decodes `streams.data` back into streams.
///
/// # Errors
/// [`crate::Error::Io`] when the bytes are not valid deflate; [`crate::Error::Json`] when
/// the JSON is not [`Streams`]; [`crate::Error::InvalidInput`] when the columns differ
/// in length.
pub fn decode_streams(bytes: &[u8]) -> Result<Streams> {
    let mut json = Vec::new();
    DeflateDecoder::new(bytes).read_to_end(&mut json)?;
    let streams: Streams = serde_json::from_slice(&json)?;
    streams.check_lengths()?;
    Ok(streams)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn sample(n: usize) -> Streams {
        let f = |i: usize| i as f64;
        Streams {
            time: (0..n).map(f).collect(),
            distance: (0..n).map(|i| Some(f(i) * 2.5)).collect(),
            lat: (0..n)
                .map(|i| (i % 7 != 0).then(|| 55.95 + f(i) * 1e-5))
                .collect(),
            lon: (0..n)
                .map(|i| (i % 7 != 0).then(|| -3.19 - f(i) * 1e-5))
                .collect(),
            altitude: vec![Some(80.5); n],
            heart_rate: (0..n).map(|i| Some(100.0 + f(i % 50))).collect(),
            speed: vec![Some(2.5); n],
            cadence: vec![None; n],
            temperature: vec![Some(-1.5); n],
        }
    }

    #[test]
    fn round_trip_keeps_every_value_and_gap() {
        let original = sample(1000);
        let decoded = decode_streams(&encode_streams(&original).unwrap()).unwrap();
        assert_eq!(decoded, original);
        let empty = Streams::default();
        assert_eq!(
            decode_streams(&encode_streams(&empty).unwrap()).unwrap(),
            empty
        );
    }

    #[test]
    fn stored_bytes_are_deflated_camel_case_json() {
        let original = sample(1000);
        let bytes = encode_streams(&original).unwrap();
        let mut json = String::new();
        DeflateDecoder::new(bytes.as_slice())
            .read_to_string(&mut json)
            .unwrap();
        assert!(json.contains("\"heartRate\":["), "{}", &json[..80]);
        assert!(bytes.len() * 4 < json.len(), "deflate barely compressed");
    }

    #[test]
    fn mismatched_columns_are_refused_both_ways() {
        let mut bad = sample(3);
        bad.lat.pop();
        assert_eq!(encode_streams(&bad).unwrap_err().kind(), "invalid_input");

        let json = serde_json::to_vec(&bad).unwrap();
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&json).unwrap();
        let bytes = encoder.finish().unwrap();
        assert_eq!(decode_streams(&bytes).unwrap_err().kind(), "invalid_input");
    }

    #[test]
    fn garbage_bytes_are_an_error_not_a_panic() {
        assert!(decode_streams(b"not deflate at all").is_err());
        assert!(decode_streams(&[]).is_err());
    }
}
