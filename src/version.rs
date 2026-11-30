//! Versions and version time.
//!
//! A release `vMAJOR.MINOR.PATCH` maps to a point on Minigraf's valid-time axis:
//! `(2000 + MAJOR)-01-01T00:00:00Z` plus MINOR days plus PATCH seconds. The mapping follows
//! release order, so a v2.x patch released after v3.0.0 still sorts before it.
//! Prereleases occupy milliseconds in the preceding second; see DESIGN.md.

use anyhow::{Context, Result, bail};
use std::cmp::Ordering;
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Version {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
    pub prerelease: Option<Prerelease>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Prerelease {
    Alpha(u8),
    Beta(u8),
    Rc(u8),
}

impl Prerelease {
    fn parse(s: &str) -> Result<Self> {
        let (number, min, max, stage): (&str, u8, u8, fn(u8) -> Self) =
            if let Some(n) = s.strip_prefix("alpha") {
                (n, 2, 99, Self::Alpha)
            } else if let Some(n) = s.strip_prefix("beta") {
                (n, 2, 99, Self::Beta)
            } else if let Some(n) = s.strip_prefix("rc") {
                (n, 1, 9, Self::Rc)
            } else {
                bail!("unsupported prerelease `{s}`");
            };
        if number.is_empty() && min == 2 {
            return Ok(stage(0));
        }
        if !number.starts_with('0')
            && number.bytes().all(|b| b.is_ascii_digit())
            && let Ok(n) = number.parse::<u8>()
            && (min..=max).contains(&n)
        {
            return Ok(stage(n));
        }
        bail!("unsupported prerelease `{s}`");
    }

    fn offset(self) -> i64 {
        match self {
            Self::Alpha(n) => 100 + i64::from(n),
            Self::Beta(n) => 400 + i64::from(n),
            Self::Rc(n) => 700 + i64::from(n),
        }
    }
}

impl fmt::Display for Prerelease {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (stage, n) = match self {
            Self::Alpha(n) => ("alpha", n),
            Self::Beta(n) => ("beta", n),
            Self::Rc(n) => ("rc", n),
        };
        write!(f, "{stage}")?;
        if *n != 0 {
            write!(f, "{n}")?;
        }
        Ok(())
    }
}

impl Ord for Version {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.prerelease, other.prerelease) {
                (Some(a), Some(b)) => a.cmp(&b),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => Ordering::Equal,
            })
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Version {
    pub fn parse(s: &str) -> Result<Self> {
        let body = s
            .strip_prefix('v')
            .with_context(|| format!("version `{s}` must start with `v`"))?;
        let (body, prerelease) = match body.split_once('-') {
            Some((base, suffix)) => (base, Some(Prerelease::parse(suffix)?)),
            None => (body, None),
        };
        let parts: Vec<&str> = body.split('.').collect();
        if parts.len() != 3 {
            bail!("version `{s}` must be vMAJOR.MINOR.PATCH");
        }
        let num = |p: &str| -> Result<u32> {
            p.parse()
                .with_context(|| format!("version `{s}`: `{p}` is not a number"))
        };
        let v = Version {
            major: num(parts[0])?,
            minor: num(parts[1])?,
            patch: num(parts[2])?,
            prerelease,
        };
        if v.minor > 300 || v.patch > 86_399 || v.major > 7_000 {
            bail!("version `{s}` is outside the version-time range");
        }
        Ok(v)
    }

    /// Version time in Unix milliseconds.
    pub fn millis(self) -> i64 {
        let days = days_from_civil(2000 + self.major as i64, 1, 1) + self.minor as i64;
        (days * 86_400 + self.patch as i64) * 1000
            + self.prerelease.map_or(0, |p| p.offset() - 1000)
    }

    /// Version time as an ISO 8601 UTC string, as Minigraf's `:valid-at` takes it.
    pub fn time(self) -> String {
        iso_from_millis(self.millis())
    }

    /// The release line, e.g. `2.0` for v2.0.4.
    pub fn line(self) -> String {
        format!("{}.{}", self.major, self.minor)
    }
}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "v{}.{}.{}", self.major, self.minor, self.patch)?;
        if let Some(pre) = self.prerelease {
            write!(f, "-{pre}")?;
        }
        Ok(())
    }
}

/// A half-open version range `[from, to)`. `None` means unbounded on that side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Window {
    pub from: Option<Version>,
    pub to: Option<Version>,
}

impl Window {
    pub const ALL: Window = Window {
        from: None,
        to: None,
    };

    pub fn intersect(self, other: Window) -> Window {
        let from = match (self.from, other.from) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (a, b) => a.or(b),
        };
        let to = match (self.to, other.to) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        Window { from, to }
    }

    #[cfg(test)]
    pub fn contains(self, v: Version) -> bool {
        self.from.is_none_or(|f| f <= v) && self.to.is_none_or(|t| v < t)
    }

    pub fn is_empty(self) -> bool {
        matches!((self.from, self.to), (Some(f), Some(t)) if f >= t)
    }
}

// Howard Hinnant's civil-date algorithms.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn iso_from_millis(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let (y, m, d) = civil_from_days(secs.div_euclid(86_400));
    let s = secs.rem_euclid(86_400);
    let fraction = match ms.rem_euclid(1000) {
        0 => String::new(),
        n => format!(".{n:03}"),
    };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}{fraction}Z",
        s / 3600,
        (s / 60) % 60,
        s % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_time_follows_semver() {
        assert_eq!(
            Version::parse("v2.0.4").unwrap().time(),
            "2002-01-01T00:00:04Z"
        );
        assert_eq!(
            Version::parse("v3.0.0").unwrap().time(),
            "2003-01-01T00:00:00Z"
        );
        assert_eq!(
            Version::parse("v0.25.0").unwrap().time(),
            "2000-01-26T00:00:00Z"
        );
        assert_eq!(
            Version::parse("v1.40.1").unwrap().time(),
            "2001-02-10T00:00:01Z"
        );
        let a = Version::parse("v2.0.9").unwrap();
        let b = Version::parse("v3.0.0").unwrap();
        assert!(a.millis() < b.millis());

        for major in [0, 1, 2, 3, 4, 100, 400, 6999] {
            for minor in [0, 1, 299] {
                let mut tags = Vec::new();
                for patch in [0, 1, 86_399] {
                    let base = format!("v{major}.{minor}.{patch}");
                    tags.push(format!("{base}-alpha"));
                    for n in 2..=99 {
                        tags.push(format!("{base}-alpha{n}"));
                    }
                    tags.push(format!("{base}-beta"));
                    for n in 2..=99 {
                        tags.push(format!("{base}-beta{n}"));
                    }
                    for n in 1..=9 {
                        tags.push(format!("{base}-rc{n}"));
                    }
                    tags.push(base);
                }
                tags.push(format!("v{major}.{}.0-alpha", minor + 1));
                tags.push(format!("v{}.0.0-alpha", major + 1));
                let versions: Vec<_> = tags.iter().map(|s| Version::parse(s).unwrap()).collect();
                for pair in versions.windows(2) {
                    assert!(pair[0] < pair[1], "{} < {}", pair[0], pair[1]);
                    assert!(pair[0].millis() < pair[1].millis());
                }
            }
        }
    }

    #[test]
    fn prerelease_times_and_display() {
        for (suffix, millis) in [
            ("alpha", 100),
            ("alpha2", 102),
            ("alpha99", 199),
            ("beta", 400),
            ("beta2", 402),
            ("beta99", 499),
            ("rc1", 701),
            ("rc9", 709),
        ] {
            let tag = format!("v3.0.0-{suffix}");
            let version = Version::parse(&tag).unwrap();
            assert_eq!(version.to_string(), tag);
            assert_eq!(version.time(), format!("2002-12-31T23:59:59.{millis:03}Z"));
            assert_eq!(version.millis(), 1_041_379_199_000 + millis);
            assert_eq!(version.line(), "3.0");
        }
        assert_eq!(iso_from_millis(-900), "1969-12-31T23:59:59.100Z");
    }

    #[test]
    fn rejects_unsupported_prereleases() {
        for suffix in [
            "",
            "alpha0",
            "alpha1",
            "alpha02",
            "alpha100",
            "alpha.1",
            "alpha+2",
            "beta0",
            "beta1",
            "beta02",
            "beta100",
            "beta.2",
            "rc",
            "rc0",
            "rc01",
            "rc10",
            "rc99",
            "rc100",
            "rc.1",
            "dev",
            "ALPHA",
            "alpha-beta",
            "alpha+build",
            "alpha2 ",
            "α",
            "alpha２",
        ] {
            let tag = format!("v3.0.0-{suffix}");
            assert!(Version::parse(&tag).is_err(), "accepted {tag}");
        }
        assert!(Version::parse("v3.0.0+build").is_err());
    }

    #[test]
    fn rejects_bad_versions() {
        assert!(Version::parse("2.0.0").is_err());
        assert!(Version::parse("v2.0").is_err());
        assert!(Version::parse("v2.x.0").is_err());
    }

    #[test]
    fn windows() {
        let v = |s| Version::parse(s).unwrap();
        let w = Window {
            from: Some(v("v2.0.3")),
            to: Some(v("v3.0.0")),
        };
        assert!(w.contains(v("v2.0.3")));
        assert!(w.contains(v("v2.0.9")));
        assert!(!w.contains(v("v2.0.2")));
        assert!(!w.contains(v("v3.0.0")));
        let since3 = Window {
            from: Some(v("v3.0.0")),
            to: None,
        };
        assert!(w.intersect(since3).is_empty());
        assert_eq!(Window::ALL.intersect(w), w);
    }
}
