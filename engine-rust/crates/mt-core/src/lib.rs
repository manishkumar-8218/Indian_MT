//! Canonical low-latency domain types for Indian MT Live Execution.
//! Prices are strictly stored in integer paise (`i64`) and timestamps in UTC epoch microseconds (`i64`).

/// Price or MTM represented in integer paise (INR * 100).
pub type Paise = i64;

/// Timestamp in UTC epoch microseconds.
pub type TimestampUs = i64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(i8)]
pub enum OptionSide {
    Call = 1,
    Put = -1,
}

#[inline]
pub fn rupees_to_paise(rupees: f64) -> Paise {
    (rupees * 100.0).round() as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_rupees_without_truncation_drift() {
        assert_eq!(rupees_to_paise(19.95), 1995);
        assert_eq!(rupees_to_paise(24500.05), 2450005);
    }
}
