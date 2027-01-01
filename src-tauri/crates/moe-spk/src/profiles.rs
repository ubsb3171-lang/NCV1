use std::fmt;

pub const SAMPLE_RATE: usize = 16_000;

/// All thresholds are UNVALIDATED until measured with owner recordings.
#[derive(Clone, Debug)]
pub struct ProfileConfig {
    pub owner_match: f32,
    pub owner_match_short: Option<f32>,
    pub owner_match_long: f32,
    pub other_match: f32,
    pub candidate_match: f32,
    pub refine_match: f32,
    pub grey_zone_floor: f32,
    pub owner_grey_zone_floor: f32,
    pub min_classify_voiced_ms: u32,
    pub long_classify_voiced_ms: u32,
    pub min_candidate_voiced_ms: u32,
    pub min_owner_voiced_ms: u32,
    pub min_owner_clips: usize,
    pub max_others: usize,
    pub max_candidates: usize,
    pub max_clipping_fraction: f32,
    pub clipping_amplitude: f32,
    pub min_pairwise_cosine: f32,
    pub min_original_owner_cosine: f32,
    pub min_classify_level_dbfs: f32,
    pub pitch_min_hz: f32,
    pub pitch_max_hz: f32,
    pub pitch_frame_ms: f32,
    pub pitch_hop_ms: f32,
    pub pitch_min_correlation: f32,
    pub pitch_min_frame_energy: f32,
    pub pitch_low_max_hz: f32,
    pub pitch_high_min_hz: f32,
}

impl Default for ProfileConfig {
    fn default() -> Self {
        Self {
            owner_match: 0.80,
            owner_match_short: Some(0.80),
            owner_match_long: 0.80,
            other_match: 0.80,
            candidate_match: 0.84,
            refine_match: 0.86,
            grey_zone_floor: 0.65,
            owner_grey_zone_floor: 0.60,
            min_classify_voiced_ms: 500,
            long_classify_voiced_ms: 4_000,
            min_candidate_voiced_ms: 2_000,
            min_owner_voiced_ms: 15_000,
            min_owner_clips: 3,
            max_others: 6,
            max_candidates: 12,
            max_clipping_fraction: 0.02,
            clipping_amplitude: 0.999,
            min_pairwise_cosine: 0.70,
            min_original_owner_cosine: 0.90,
            min_classify_level_dbfs: -90.0,
            pitch_min_hz: 60.0,
            pitch_max_hz: 500.0,
            pitch_frame_ms: 30.0,
            pitch_hop_ms: 10.0,
            pitch_min_correlation: 0.65,
            pitch_min_frame_energy: 1e-5,
            pitch_low_max_hz: 130.0,
            pitch_high_min_hz: 210.0,
        }
    }
}

impl ProfileConfig {
    /// Returns per-model thresholds keyed by model SHA-256 (like the fbank table).
    /// Unknown models fall back to `ProfileConfig::default()`.
    ///
    /// UNVALIDATED: Model A values below were calibrated on clean, female-only,
    /// single-session SLR80 read speech. Household members and children score
    /// higher against the owner than unrelated adult SLR80 speakers.
    pub fn for_model(sha256: &str) -> Self {
        if sha256 == crate::fbank::MODEL_A_SHA256 {
            return Self {
                // UNVALIDATED: 2-fold SLR80 first_4s lowest threshold with FAR<=1% & accept>=95%.
                owner_match: 0.5728,
                // UNVALIDATED: 2-fold SLR80 first_2s lowest threshold with FAR<=1% & accept>=95%.
                owner_match_short: Some(0.5391),
                // UNVALIDATED: 2-fold SLR80 first_4s lowest threshold with FAR<=1% & accept>=95%.
                owner_match_long: 0.5728,
                // UNVALIDATED: SLR80 4s different-speaker pairwise p99 (1.0% false match at 4s).
                other_match: 0.5460,
                // UNVALIDATED: SLR80 4s different-speaker pairwise p99.5 (0.5% false promote at 4s).
                candidate_match: 0.5686,
                // UNVALIDATED: SLR80 4s same-speaker centroid-vs-test p25 (above impostor max).
                refine_match: 0.8131,
                // UNVALIDATED: SLR80 4s different-speaker pairwise p95.
                grey_zone_floor: 0.4718,
                // UNVALIDATED: SLR80 2s impostor centroid-vs-test p95.
                owner_grey_zone_floor: 0.4803,
                // UNVALIDATED: minimum voiced duration for classification (below -> Unknown(TooShort)).
                min_classify_voiced_ms: 2_000,
                long_classify_voiced_ms: 4_000,
                ..Self::default()
            };
        }
        Self::default()
    }

    pub fn validate(&self) -> Result<(), String> {
        let mut unit_fields = vec![
            ("owner_match", self.owner_match),
            ("owner_match_long", self.owner_match_long),
            ("other_match", self.other_match),
            ("candidate_match", self.candidate_match),
            ("refine_match", self.refine_match),
            ("grey_zone_floor", self.grey_zone_floor),
            ("owner_grey_zone_floor", self.owner_grey_zone_floor),
            ("min_pairwise_cosine", self.min_pairwise_cosine),
            ("min_original_owner_cosine", self.min_original_owner_cosine),
            ("max_clipping_fraction", self.max_clipping_fraction),
            ("clipping_amplitude", self.clipping_amplitude),
            ("pitch_min_correlation", self.pitch_min_correlation),
        ];
        if let Some(short) = self.owner_match_short {
            unit_fields.push(("owner_match_short", short));
        }
        for (name, value) in unit_fields {
            if !value.is_finite() || value <= 0.0 || value >= 1.0 {
                return Err(format!(
                    "ProfileConfig.{name} must be strictly in (0, 1); got {value}"
                ));
            }
        }
        if self.owner_grey_zone_floor >= self.owner_match {
            return Err("ProfileConfig requires owner_grey_zone_floor < owner_match".into());
        }
        if self.owner_grey_zone_floor >= self.owner_match_long {
            return Err("ProfileConfig requires owner_grey_zone_floor < owner_match_long".into());
        }
        if let Some(short) = self.owner_match_short {
            if self.owner_grey_zone_floor >= short {
                return Err(
                    "ProfileConfig requires owner_grey_zone_floor < owner_match_short".into(),
                );
            }
            if short > self.refine_match {
                return Err("ProfileConfig requires owner_match_short <= refine_match".into());
            }
        }
        if self.grey_zone_floor >= self.other_match {
            return Err("ProfileConfig requires grey_zone_floor < other_match".into());
        }
        if self.other_match > self.candidate_match {
            return Err("ProfileConfig requires other_match <= candidate_match".into());
        }
        if self.owner_match > self.refine_match {
            return Err("ProfileConfig requires owner_match <= refine_match".into());
        }
        if self.owner_match_long > self.refine_match {
            return Err("ProfileConfig requires owner_match_long <= refine_match".into());
        }
        if self.min_classify_voiced_ms > self.long_classify_voiced_ms {
            return Err(
                "ProfileConfig requires min_classify_voiced_ms <= long_classify_voiced_ms".into(),
            );
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
pub struct EnrollmentClip {
    pub samples: Vec<f32>,
    pub voiced_ms: u32,
    pub embedding: Vec<f32>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum EnrollmentError {
    InvalidName,
    TooFewClips {
        actual: usize,
        minimum: usize,
    },
    TooShort {
        actual_ms: u64,
        minimum_ms: u64,
    },
    InvalidSamples {
        clip_index: usize,
    },
    Clipped {
        clip_index: usize,
        fraction: f32,
        maximum: f32,
    },
    LowLevel {
        clip_index: usize,
        level_dbfs: f32,
        floor_dbfs: f32,
    },
    InvalidEmbedding {
        clip_index: usize,
    },
    Inconsistent {
        minimum_cosine: f32,
        required_cosine: f32,
    },
    AlreadyEnrolled,
}

impl fmt::Display for EnrollmentError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidName => write!(
                f,
                "owner name must be 1 to 40 trimmed characters without control characters"
            ),
            Self::TooFewClips { actual, minimum } => {
                write!(f, "enrollment needs at least {minimum} clips; got {actual}")
            }
            Self::TooShort { actual_ms, minimum_ms } => write!(
                f,
                "enrollment needs {minimum_ms} voiced ms; got {actual_ms}"
            ),
            Self::InvalidSamples { clip_index } => {
                write!(f, "enrollment clip {clip_index} has invalid or empty samples")
            }
            Self::Clipped { clip_index, fraction, maximum } => write!(
                f,
                "enrollment clip {clip_index} clipping fraction {fraction:.4} exceeds {maximum:.4}"
            ),
            Self::LowLevel {
                clip_index,
                level_dbfs,
                floor_dbfs,
            } => write!(
                f,
                "enrollment clip {clip_index} level {level_dbfs:.1} dBFS is below caller floor {floor_dbfs:.1} dBFS"
            ),
            Self::InvalidEmbedding { clip_index } => {
                write!(f, "enrollment clip {clip_index} has invalid embedding")
            }
            Self::Inconsistent {
                minimum_cosine,
                required_cosine,
            } => write!(
                f,
                "enrollment clips are inconsistent: minimum cosine {minimum_cosine:.4}, required {required_cosine:.4}"
            ),
            Self::AlreadyEnrolled => write!(f, "owner is already enrolled"),
        }
    }
}

impl std::error::Error for EnrollmentError {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UnknownReason {
    TooShort,
    LowQuality,
    GreyZone,
    CapReached,
    Candidate,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ProfileLabel {
    Owner { similarity: f32 },
    Other { id: String, similarity: f32 },
    Unknown { reason: UnknownReason },
}

#[derive(Clone, Debug, PartialEq)]
pub enum RefinementResult {
    Updated { similarity: f32 },
    Rejected(RefinementRejection),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RefinementRejection {
    NoOwner,
    InvalidEmbedding,
    BelowThreshold,
    DriftLimit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PitchBand {
    Low,
    Mid,
    High,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PitchInfo {
    pub f0_median_hz: f32,
    pub band: PitchBand,
}

#[derive(Clone, Debug)]
struct Candidate {
    embedding: Vec<f32>,
}

#[derive(Clone, Debug)]
struct OtherProfile {
    id: String,
    embedding: Vec<f32>,
    count: usize,
}

#[derive(Clone, Debug)]
struct OwnerProfile {
    name: String,
    centroid: Vec<f32>,
    original_centroid: Vec<f32>,
}

#[derive(Clone, Debug)]
pub struct Profiles {
    config: ProfileConfig,
    owner: Option<OwnerProfile>,
    others: Vec<OtherProfile>,
    candidates: Vec<Candidate>,
    next_other: usize,
}

impl Profiles {
    pub fn try_new(config: ProfileConfig) -> Result<Self, String> {
        config.validate()?;
        Ok(Self {
            config,
            owner: None,
            others: Vec::new(),
            candidates: Vec::new(),
            next_other: 1,
        })
    }

    pub fn new(config: ProfileConfig) -> Self {
        Self::try_new(config).unwrap_or_else(|error| panic!("invalid ProfileConfig: {error}"))
    }

    pub fn for_model(sha256: &str) -> Result<Self, String> {
        Self::try_new(ProfileConfig::for_model(sha256))
    }

    pub fn with_defaults() -> Self {
        Self::new(ProfileConfig::default())
    }

    pub fn set_config(&mut self, config: ProfileConfig) -> Result<(), String> {
        config.validate()?;
        self.config = config;
        Ok(())
    }

    pub fn config(&self) -> &ProfileConfig {
        &self.config
    }

    pub fn owner_name(&self) -> Option<&str> {
        self.owner.as_ref().map(|owner| owner.name.as_str())
    }

    pub fn owner_centroid(&self) -> Option<&[f32]> {
        self.owner.as_ref().map(|owner| owner.centroid.as_slice())
    }

    pub fn owner_original_centroid(&self) -> Option<&[f32]> {
        self.owner
            .as_ref()
            .map(|owner| owner.original_centroid.as_slice())
    }

    pub fn similarity_scores(&self, embedding: &[f32]) -> (Option<f32>, Option<f32>) {
        let Some(normalized) = normalize(embedding) else {
            return (None, None);
        };
        let owner = self.owner.as_ref().and_then(|owner| {
            (owner.centroid.len() == normalized.len()).then(|| cosine(&owner.centroid, &normalized))
        });
        let mut best_other = None;
        for other in &self.others {
            if other.embedding.len() != normalized.len() {
                continue;
            }
            let similarity = cosine(&other.embedding, &normalized);
            if best_other.is_none_or(|best| similarity > best) {
                best_other = Some(similarity);
            }
        }
        (owner, best_other)
    }

    pub fn owner_enrolled(&self) -> bool {
        self.owner.is_some()
    }

    pub fn other_count(&self) -> usize {
        self.others.len()
    }

    pub fn candidate_count(&self) -> usize {
        self.candidates.len()
    }

    pub fn enroll_owner(
        &mut self,
        name: &str,
        clips: &[EnrollmentClip],
        minimum_level_dbfs: f32,
    ) -> Result<u64, EnrollmentError> {
        if self.owner.is_some() {
            return Err(EnrollmentError::AlreadyEnrolled);
        }
        let trimmed = name.trim();
        if trimmed.is_empty()
            || trimmed.chars().count() > 40
            || trimmed.chars().any(char::is_control)
        {
            return Err(EnrollmentError::InvalidName);
        }
        if clips.len() < self.config.min_owner_clips {
            return Err(EnrollmentError::TooFewClips {
                actual: clips.len(),
                minimum: self.config.min_owner_clips,
            });
        }

        let total_voiced_ms = clips
            .iter()
            .map(|clip| u64::from(clip.voiced_ms))
            .sum::<u64>();
        if total_voiced_ms < u64::from(self.config.min_owner_voiced_ms) {
            return Err(EnrollmentError::TooShort {
                actual_ms: total_voiced_ms,
                minimum_ms: u64::from(self.config.min_owner_voiced_ms),
            });
        }

        let mut embeddings = Vec::with_capacity(clips.len());
        for (clip_index, clip) in clips.iter().enumerate() {
            if clip.samples.is_empty() || clip.samples.iter().any(|sample| !sample.is_finite()) {
                return Err(EnrollmentError::InvalidSamples { clip_index });
            }
            let clipped = clip
                .samples
                .iter()
                .filter(|sample| sample.abs() >= self.config.clipping_amplitude)
                .count();
            let clipping_fraction = clipped as f32 / clip.samples.len() as f32;
            if clipping_fraction > self.config.max_clipping_fraction {
                return Err(EnrollmentError::Clipped {
                    clip_index,
                    fraction: clipping_fraction,
                    maximum: self.config.max_clipping_fraction,
                });
            }
            let rms = (clip
                .samples
                .iter()
                .map(|sample| f64::from(*sample) * f64::from(*sample))
                .sum::<f64>()
                / clip.samples.len() as f64)
                .sqrt();
            let level_dbfs = if rms > 0.0 {
                (20.0 * rms.log10()) as f32
            } else {
                -120.0
            };
            if !minimum_level_dbfs.is_finite() || level_dbfs < minimum_level_dbfs {
                return Err(EnrollmentError::LowLevel {
                    clip_index,
                    level_dbfs,
                    floor_dbfs: minimum_level_dbfs,
                });
            }
            let embedding = normalize(&clip.embedding)
                .ok_or(EnrollmentError::InvalidEmbedding { clip_index })?;
            if embeddings
                .first()
                .is_some_and(|first: &Vec<f32>| first.len() != embedding.len())
            {
                return Err(EnrollmentError::InvalidEmbedding { clip_index });
            }
            embeddings.push(embedding);
        }

        let minimum_cosine = minimum_pairwise_cosine(&embeddings)
            .ok_or(EnrollmentError::InvalidEmbedding { clip_index: 0 })?;
        if minimum_cosine < self.config.min_pairwise_cosine {
            return Err(EnrollmentError::Inconsistent {
                minimum_cosine,
                required_cosine: self.config.min_pairwise_cosine,
            });
        }
        let centroid = mean_normalized(&embeddings)
            .ok_or(EnrollmentError::InvalidEmbedding { clip_index: 0 })?;
        self.owner = Some(OwnerProfile {
            name: trimmed.to_owned(),
            original_centroid: centroid.clone(),
            centroid,
        });
        Ok(total_voiced_ms)
    }

    pub fn restore_owner(&mut self, name: &str, centroid: Vec<f32>) -> Result<(), EnrollmentError> {
        let trimmed = name.trim();
        if trimmed.is_empty()
            || trimmed.chars().count() > 40
            || trimmed.chars().any(char::is_control)
        {
            return Err(EnrollmentError::InvalidName);
        }
        let centroid =
            normalize(&centroid).ok_or(EnrollmentError::InvalidEmbedding { clip_index: 0 })?;
        self.owner = Some(OwnerProfile {
            name: trimmed.to_owned(),
            original_centroid: centroid.clone(),
            centroid,
        });
        self.reset_call();
        Ok(())
    }

    pub fn classify(&mut self, embedding: &[f32], voiced_ms: u32, level_dbfs: f32) -> ProfileLabel {
        if voiced_ms < self.config.min_classify_voiced_ms {
            return ProfileLabel::Unknown {
                reason: UnknownReason::TooShort,
            };
        }
        if !level_dbfs.is_finite() || level_dbfs < self.config.min_classify_level_dbfs {
            return ProfileLabel::Unknown {
                reason: UnknownReason::LowQuality,
            };
        }
        let Some(normalized) = normalize(embedding) else {
            return ProfileLabel::Unknown {
                reason: UnknownReason::LowQuality,
            };
        };
        if let Some(owner) = &self.owner {
            if owner.centroid.len() != normalized.len() {
                return ProfileLabel::Unknown {
                    reason: UnknownReason::LowQuality,
                };
            }
            let owner_threshold = if voiced_ms >= self.config.long_classify_voiced_ms {
                Some(self.config.owner_match_long)
            } else {
                self.config.owner_match_short
            };
            let Some(owner_threshold) = owner_threshold else {
                return ProfileLabel::Unknown {
                    reason: UnknownReason::TooShort,
                };
            };
            let similarity = cosine(&owner.centroid, &normalized);
            if similarity >= owner_threshold {
                return ProfileLabel::Owner { similarity };
            }
            if similarity >= self.config.owner_grey_zone_floor {
                return ProfileLabel::Unknown {
                    reason: UnknownReason::GreyZone,
                };
            }
        }

        let mut best_other: Option<(usize, f32)> = None;
        for (index, other) in self.others.iter().enumerate() {
            if other.embedding.len() != normalized.len() {
                continue;
            }
            let similarity = cosine(&other.embedding, &normalized);
            if best_other.is_none_or(|(_, best)| similarity > best) {
                best_other = Some((index, similarity));
            }
        }
        if let Some((index, similarity)) = best_other {
            if similarity >= self.config.other_match {
                let other = &self.others[index];
                let Some(refined) = running_mean(&other.embedding, other.count, &normalized) else {
                    return ProfileLabel::Unknown {
                        reason: UnknownReason::LowQuality,
                    };
                };
                let other = &mut self.others[index];
                other.embedding = refined;
                other.count += 1;
                return ProfileLabel::Other {
                    id: other.id.clone(),
                    similarity,
                };
            }
            if similarity >= self.config.grey_zone_floor {
                return ProfileLabel::Unknown {
                    reason: UnknownReason::GreyZone,
                };
            }
        }

        if voiced_ms < self.config.min_candidate_voiced_ms {
            return ProfileLabel::Unknown {
                reason: UnknownReason::TooShort,
            };
        }

        let mut best_candidate: Option<(usize, f32)> = None;
        for (index, candidate) in self.candidates.iter().enumerate() {
            if candidate.embedding.len() != normalized.len() {
                continue;
            }
            let similarity = cosine(&candidate.embedding, &normalized);
            if best_candidate.is_none_or(|(_, best)| similarity > best) {
                best_candidate = Some((index, similarity));
            }
        }
        if let Some((index, similarity)) = best_candidate {
            if similarity >= self.config.candidate_match {
                if self.others.len() >= self.config.max_others {
                    return ProfileLabel::Unknown {
                        reason: UnknownReason::CapReached,
                    };
                }
                let candidate = self.candidates.remove(index);
                let Some(promoted) = mean_normalized(&[candidate.embedding, normalized]) else {
                    return ProfileLabel::Unknown {
                        reason: UnknownReason::LowQuality,
                    };
                };
                let id = self.promote(promoted);
                return ProfileLabel::Other { id, similarity };
            }
            if similarity >= self.config.grey_zone_floor {
                return ProfileLabel::Unknown {
                    reason: UnknownReason::GreyZone,
                };
            }
        }

        if self.others.len() >= self.config.max_others {
            return ProfileLabel::Unknown {
                reason: UnknownReason::CapReached,
            };
        }
        if self.candidates.len() >= self.config.max_candidates {
            if self.config.max_candidates == 0 {
                return ProfileLabel::Unknown {
                    reason: UnknownReason::Candidate,
                };
            }
            self.candidates.remove(0);
        }
        self.candidates.push(Candidate {
            embedding: normalized,
        });
        ProfileLabel::Unknown {
            reason: UnknownReason::Candidate,
        }
    }

    pub fn refine_owner(&mut self, embedding: &[f32]) -> RefinementResult {
        let Some(owner) = self.owner.as_mut() else {
            return RefinementResult::Rejected(RefinementRejection::NoOwner);
        };
        let Some(normalized) = normalize(embedding) else {
            return RefinementResult::Rejected(RefinementRejection::InvalidEmbedding);
        };
        if normalized.len() != owner.centroid.len() {
            return RefinementResult::Rejected(RefinementRejection::InvalidEmbedding);
        }
        let similarity = cosine(&owner.centroid, &normalized);
        if similarity < self.config.refine_match {
            return RefinementResult::Rejected(RefinementRejection::BelowThreshold);
        }
        let Some(refined) = mean_normalized(&[owner.centroid.clone(), normalized]) else {
            return RefinementResult::Rejected(RefinementRejection::InvalidEmbedding);
        };
        if cosine(&owner.original_centroid, &refined) < self.config.min_original_owner_cosine {
            return RefinementResult::Rejected(RefinementRejection::DriftLimit);
        }
        owner.centroid = refined;
        RefinementResult::Updated { similarity }
    }

    pub fn pitch_band(&self, samples: &[f32]) -> Option<PitchInfo> {
        pitch_band_with_config(samples, &self.config)
    }

    pub fn reset_call(&mut self) {
        self.others.clear();
        self.candidates.clear();
        self.next_other = 1;
    }

    fn promote(&mut self, embedding: Vec<f32>) -> String {
        let id = format!("other-{}", self.next_other);
        self.next_other += 1;
        self.others.push(OtherProfile {
            id: id.clone(),
            embedding,
            count: 2,
        });
        id
    }
}

pub fn pitch_band(samples: &[f32]) -> Option<PitchInfo> {
    pitch_band_with_config(samples, &ProfileConfig::default())
}

pub fn pitch_band_with_config(samples: &[f32], config: &ProfileConfig) -> Option<PitchInfo> {
    let window = (SAMPLE_RATE as f32 * config.pitch_frame_ms / 1000.0).round() as usize;
    let hop = (SAMPLE_RATE as f32 * config.pitch_hop_ms / 1000.0).round() as usize;
    if window == 0
        || hop == 0
        || config.pitch_min_hz <= 0.0
        || config.pitch_max_hz <= config.pitch_min_hz
    {
        return None;
    }
    if samples.len() < window || samples.iter().any(|sample| !sample.is_finite()) {
        return None;
    }
    let min_lag = (SAMPLE_RATE as f32 / config.pitch_max_hz).floor() as usize;
    let max_lag = (SAMPLE_RATE as f32 / config.pitch_min_hz).ceil() as usize;
    let mut pitches = Vec::new();
    for start in (0..=samples.len() - window).step_by(hop) {
        let frame = &samples[start..start + window];
        let mean = frame.iter().map(|sample| f64::from(*sample)).sum::<f64>() / window as f64;
        let centered: Vec<f64> = frame
            .iter()
            .map(|sample| f64::from(*sample) - mean)
            .collect();
        let energy = centered.iter().map(|sample| sample * sample).sum::<f64>();
        if energy / (window as f64) < f64::from(config.pitch_min_frame_energy) {
            continue;
        }
        let mut correlations = Vec::with_capacity(max_lag - min_lag + 1);
        for lag in min_lag..=max_lag.min(window / 2) {
            let overlap = window - lag;
            let mut product = 0.0;
            let mut left_energy = 0.0;
            let mut right_energy = 0.0;
            for index in 0..overlap {
                let left = centered[index];
                let right = centered[index + lag];
                product += left * right;
                left_energy += left * left;
                right_energy += right * right;
            }
            let denominator = (left_energy * right_energy).sqrt();
            let correlation = if denominator > 0.0 {
                product / denominator
            } else {
                0.0
            };
            correlations.push(correlation);
        }
        let best = correlations
            .iter()
            .enumerate()
            .skip(1)
            .find(|(index, correlation)| {
                **correlation >= f64::from(config.pitch_min_correlation)
                    && **correlation >= correlations[index - 1]
                    && correlations
                        .get(index + 1)
                        .is_some_and(|next| **correlation >= *next)
            });
        if let Some((index, _)) = best {
            let lag = min_lag + index;
            let frequency = SAMPLE_RATE as f32 / lag as f32;
            if (config.pitch_min_hz..=config.pitch_max_hz).contains(&frequency) {
                pitches.push(frequency);
            }
        }
    }
    if pitches.is_empty() {
        return None;
    }
    pitches.sort_by(f32::total_cmp);
    let median = pitches[pitches.len() / 2];
    let band = if median <= config.pitch_low_max_hz {
        PitchBand::Low
    } else if median < config.pitch_high_min_hz {
        PitchBand::Mid
    } else {
        PitchBand::High
    };
    Some(PitchInfo {
        f0_median_hz: median,
        band,
    })
}

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let dot = a
        .iter()
        .zip(b)
        .map(|(left, right)| f64::from(*left) * f64::from(*right))
        .sum::<f64>();
    let norm_a = a
        .iter()
        .map(|value| f64::from(*value) * f64::from(*value))
        .sum::<f64>()
        .sqrt();
    let norm_b = b
        .iter()
        .map(|value| f64::from(*value) * f64::from(*value))
        .sum::<f64>()
        .sqrt();
    if norm_a <= f64::EPSILON || norm_b <= f64::EPSILON {
        0.0
    } else {
        (dot / (norm_a * norm_b)).clamp(-1.0, 1.0) as f32
    }
}

fn normalize(values: &[f32]) -> Option<Vec<f32>> {
    if values.is_empty() || values.iter().any(|value| !value.is_finite()) {
        return None;
    }
    let norm = values
        .iter()
        .map(|value| f64::from(*value) * f64::from(*value))
        .sum::<f64>()
        .sqrt();
    if norm <= f64::EPSILON || !norm.is_finite() {
        return None;
    }
    Some(
        values
            .iter()
            .map(|value| (f64::from(*value) / norm) as f32)
            .collect(),
    )
}

fn mean_normalized(vectors: &[Vec<f32>]) -> Option<Vec<f32>> {
    let first = vectors.first()?;
    let mut mean = vec![0.0f64; first.len()];
    for vector in vectors {
        if vector.len() != first.len() || vector.iter().any(|value| !value.is_finite()) {
            return None;
        }
        for (sum, value) in mean.iter_mut().zip(vector) {
            *sum += f64::from(*value);
        }
    }
    normalize(&mean.iter().map(|value| *value as f32).collect::<Vec<_>>())
}

fn running_mean(existing: &[f32], count: usize, incoming: &[f32]) -> Option<Vec<f32>> {
    if count == 0 || existing.len() != incoming.len() {
        return None;
    }
    let divisor = count as f64 + 1.0;
    let mean = existing
        .iter()
        .zip(incoming)
        .map(|(old, new)| (f64::from(*old) * count as f64 + f64::from(*new)) / divisor)
        .map(|value| value as f32)
        .collect::<Vec<_>>();
    normalize(&mean)
}

fn minimum_pairwise_cosine(vectors: &[Vec<f32>]) -> Option<f32> {
    if vectors.len() < 2 {
        return None;
    }
    let mut minimum = f32::INFINITY;
    for left in 0..vectors.len() {
        for right in left + 1..vectors.len() {
            minimum = minimum.min(cosine(&vectors[left], &vectors[right]));
        }
    }
    Some(minimum)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(embedding: &[f32], voiced_ms: u32) -> EnrollmentClip {
        EnrollmentClip {
            samples: vec![0.1; 16_000],
            voiced_ms,
            embedding: embedding.to_vec(),
        }
    }

    fn enrolled(config: ProfileConfig) -> Profiles {
        let mut profiles = Profiles::new(config);
        profiles
            .enroll_owner(
                "  owner-parker ",
                &[
                    clip(&[1.0, 0.0], 5_000),
                    clip(&[1.0, 0.0], 5_000),
                    clip(&[1.0, 0.0], 5_000),
                ],
                -60.0,
            )
            .unwrap();
        profiles
    }

    fn candidate(profiles: &mut Profiles, vector: &[f32]) -> ProfileLabel {
        profiles.classify(vector, 2_000, -20.0)
    }

    fn harmonic(frequency: f32) -> Vec<f32> {
        let length = SAMPLE_RATE * 2;
        (0..length)
            .map(|index| {
                let t = index as f32 / SAMPLE_RATE as f32;
                let mut value = 0.0;
                for harmonic in 1..=8 {
                    value += (1.0 / harmonic as f32)
                        * (2.0 * std::f32::consts::PI * frequency * harmonic as f32 * t).sin();
                }
                value * 0.15
            })
            .collect()
    }

    #[test]
    fn owner_is_recognized_above_threshold() {
        let mut profiles = enrolled(ProfileConfig::default());
        assert!(matches!(
            candidate(&mut profiles, &[1.0, 0.0]),
            ProfileLabel::Owner { similarity } if similarity >= profiles.config.owner_match
        ));
        assert_eq!(profiles.owner_name(), Some("owner-parker"));
    }

    #[test]
    fn two_separate_utterances_promote_a_stranger() {
        let mut profiles = enrolled(ProfileConfig::default());
        assert_eq!(
            candidate(&mut profiles, &[0.0, 1.0]),
            ProfileLabel::Unknown {
                reason: UnknownReason::Candidate
            }
        );
        assert!(matches!(
            candidate(&mut profiles, &[0.0, 1.0]),
            ProfileLabel::Other { id, .. } if id == "other-1"
        ));
        assert_eq!(profiles.other_count(), 1);
    }

    #[test]
    fn short_utterances_do_not_create_or_promote_candidates() {
        let mut profiles = enrolled(ProfileConfig::default());
        assert_eq!(
            profiles.classify(&[0.0, 1.0], 500, -20.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::TooShort
            }
        );
        assert_eq!(profiles.candidate_count(), 0);
        assert!(matches!(
            profiles.classify(&[1.0, 0.0], 500, -20.0),
            ProfileLabel::Owner { .. }
        ));

        candidate(&mut profiles, &[0.0, 1.0]);
        assert_eq!(
            profiles.classify(&[0.0, 1.0], 500, -20.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::TooShort
            }
        );
        assert_eq!(profiles.candidate_count(), 1);
        assert_eq!(profiles.other_count(), 0);
    }

    #[test]
    fn promoted_profile_uses_both_embeddings_and_updates_on_confident_matches() {
        let mut profiles = enrolled(ProfileConfig::default());
        candidate(&mut profiles, &[0.0, 1.0]);
        candidate(&mut profiles, &[0.0, 1.0]);
        let promoted = profiles.others[0].embedding.clone();
        let expected = normalize(&[0.0, 1.0]).unwrap();
        assert_eq!(promoted.len(), expected.len());
        for (actual, expected) in promoted.iter().zip(expected.iter()) {
            assert!((actual - expected).abs() < 1e-6);
        }

        let third = normalize(&[0.1, 1.0]).unwrap();
        assert!(matches!(
            profiles.classify(&third, 500, -20.0),
            ProfileLabel::Other { .. }
        ));
        let running =
            normalize(&[promoted[0] * 2.0 + third[0], promoted[1] * 2.0 + third[1]]).unwrap();
        assert_eq!(profiles.others[0].embedding.len(), running.len());
        for (actual, expected) in profiles.others[0].embedding.iter().zip(running.iter()) {
            assert!((actual - expected).abs() < 1e-6);
        }
    }

    #[test]
    fn candidate_capacity_evicts_oldest_pending_candidate() {
        let config = ProfileConfig {
            max_candidates: 2,
            ..ProfileConfig::default()
        };
        let mut profiles = enrolled(config);
        candidate(&mut profiles, &[0.0, 1.0]);
        candidate(&mut profiles, &[-1.0, 0.0]);
        candidate(&mut profiles, &[0.0, -1.0]);

        assert_eq!(profiles.candidate_count(), 2);
        assert_eq!(
            profiles.candidates[0].embedding,
            normalize(&[-1.0, 0.0]).unwrap()
        );
        assert_eq!(
            profiles.candidates[1].embedding,
            normalize(&[0.0, -1.0]).unwrap()
        );
    }

    #[test]
    fn interleaved_strangers_are_promoted_in_order_of_second_match() {
        let mut profiles = enrolled(ProfileConfig::default());
        candidate(&mut profiles, &[0.0, 1.0]);
        candidate(&mut profiles, &[-1.0, 0.0]);
        assert!(matches!(
            candidate(&mut profiles, &[0.0, 1.0]),
            ProfileLabel::Other { ref id, .. } if id == "other-1"
        ));
        assert!(matches!(
            candidate(&mut profiles, &[-1.0, 0.0]),
            ProfileLabel::Other { ref id, .. } if id == "other-2"
        ));
    }

    #[test]
    fn a_single_stray_utterance_does_not_create_a_profile() {
        let mut profiles = enrolled(ProfileConfig::default());
        assert!(matches!(
            candidate(&mut profiles, &[0.0, 1.0]),
            ProfileLabel::Unknown {
                reason: UnknownReason::Candidate
            }
        ));
        assert_eq!(profiles.other_count(), 0);
    }

    #[test]
    fn grey_zone_does_not_create_a_candidate_or_profile() {
        let mut profiles = enrolled(ProfileConfig::default());
        let angle = 0.72f32;
        let result = candidate(&mut profiles, &[angle, (1.0 - angle * angle).sqrt()]);
        assert_eq!(
            result,
            ProfileLabel::Unknown {
                reason: UnknownReason::GreyZone
            }
        );
        assert_eq!(profiles.candidate_count(), 0);
        assert_eq!(profiles.other_count(), 0);
    }

    #[test]
    fn owner_vector_does_not_become_a_phantom_other() {
        let mut profiles = enrolled(ProfileConfig::default());
        let cosine = 0.64f32;
        let vector = [cosine, (1.0 - cosine * cosine).sqrt()];
        assert_eq!(
            candidate(&mut profiles, &vector),
            ProfileLabel::Unknown {
                reason: UnknownReason::GreyZone
            }
        );
        assert_eq!(
            candidate(&mut profiles, &vector),
            ProfileLabel::Unknown {
                reason: UnknownReason::GreyZone
            }
        );
        assert_eq!(profiles.candidate_count(), 0);
        assert_eq!(profiles.other_count(), 0);
    }

    #[test]
    fn other_cap_returns_unknown() {
        let config = ProfileConfig {
            max_others: 1,
            ..ProfileConfig::default()
        };
        let mut profiles = enrolled(config);
        candidate(&mut profiles, &[0.0, 1.0]);
        candidate(&mut profiles, &[0.0, 1.0]);
        assert_eq!(
            candidate(&mut profiles, &[-1.0, 0.0]),
            ProfileLabel::Unknown {
                reason: UnknownReason::CapReached
            }
        );
    }

    #[test]
    fn reset_call_clears_others_and_candidates_but_keeps_owner() {
        let mut profiles = enrolled(ProfileConfig::default());
        candidate(&mut profiles, &[0.0, 1.0]);
        candidate(&mut profiles, &[0.0, 1.0]);
        candidate(&mut profiles, &[-1.0, 0.0]);
        profiles.reset_call();
        assert_eq!(profiles.owner_name(), Some("owner-parker"));
        assert_eq!(profiles.other_count(), 0);
        assert_eq!(profiles.candidate_count(), 0);
        assert!(matches!(
            candidate(&mut profiles, &[0.0, 1.0]),
            ProfileLabel::Unknown {
                reason: UnknownReason::Candidate
            }
        ));
    }

    #[test]
    fn owner_refinement_obeys_similarity_and_original_centroid_drift_cap() {
        let config = ProfileConfig {
            refine_match: 0.86,
            ..ProfileConfig::default()
        };
        let mut profiles = enrolled(config);
        assert_eq!(
            profiles.refine_owner(&[-1.0, 0.0]),
            RefinementResult::Rejected(RefinementRejection::BelowThreshold)
        );
        let at_thirty_degrees = [0.866_025_4, 0.5];
        assert!(matches!(
            profiles.refine_owner(&at_thirty_degrees),
            RefinementResult::Updated { .. }
        ));
        assert!(matches!(
            profiles.refine_owner(&at_thirty_degrees),
            RefinementResult::Updated { .. }
        ));
        assert_eq!(
            profiles.refine_owner(&at_thirty_degrees),
            RefinementResult::Rejected(RefinementRejection::DriftLimit)
        );
        assert!(
            cosine(
                profiles.owner_original_centroid().unwrap(),
                profiles.owner_centroid().unwrap()
            ) >= 0.90
        );
    }

    #[test]
    fn enrollment_rejects_too_little_voiced_time() {
        let mut profiles = Profiles::with_defaults();
        let result = profiles.enroll_owner(
            "owner",
            &[
                clip(&[1.0, 0.0], 2_000),
                clip(&[1.0, 0.0], 2_000),
                clip(&[1.0, 0.0], 2_000),
            ],
            -60.0,
        );
        assert!(matches!(result, Err(EnrollmentError::TooShort { .. })));
    }

    #[test]
    fn enrollment_rejects_clipping_and_low_level_audio() {
        let mut profiles = Profiles::with_defaults();
        let mut clipped = clip(&[1.0, 0.0], 5_000);
        clipped.samples.fill(1.0);
        assert!(matches!(
            profiles.enroll_owner(
                "owner",
                &[clipped, clip(&[1.0, 0.0], 5_000), clip(&[1.0, 0.0], 5_000)],
                -60.0
            ),
            Err(EnrollmentError::Clipped { .. })
        ));

        let mut quiet = clip(&[1.0, 0.0], 5_000);
        quiet.samples.fill(0.000_001);
        assert!(matches!(
            profiles.enroll_owner(
                "owner",
                &[quiet, clip(&[1.0, 0.0], 5_000), clip(&[1.0, 0.0], 5_000)],
                -60.0
            ),
            Err(EnrollmentError::LowLevel { .. })
        ));
    }

    #[test]
    fn enrollment_rejects_inconsistent_embeddings_and_too_few_clips() {
        let mut profiles = Profiles::with_defaults();
        assert!(matches!(
            profiles.enroll_owner("owner", &[clip(&[1.0, 0.0], 15_000)], -60.0),
            Err(EnrollmentError::TooFewClips { .. })
        ));
        assert!(matches!(
            profiles.enroll_owner(
                "owner",
                &[
                    clip(&[1.0, 0.0], 5_000),
                    clip(&[-1.0, 0.0], 5_000),
                    clip(&[1.0, 0.0], 5_000)
                ],
                -60.0
            ),
            Err(EnrollmentError::Inconsistent { .. })
        ));
    }

    #[test]
    fn enrollment_validates_trimmed_name() {
        let mut profiles = Profiles::with_defaults();
        assert!(matches!(
            profiles.enroll_owner(
                " bad\nname ",
                &[
                    clip(&[1.0, 0.0], 5_000),
                    clip(&[1.0, 0.0], 5_000),
                    clip(&[1.0, 0.0], 5_000)
                ],
                -60.0
            ),
            Err(EnrollmentError::InvalidName)
        ));
    }

    #[test]
    fn classifies_short_and_low_quality_input_as_unknown() {
        let mut profiles = enrolled(ProfileConfig::default());
        assert_eq!(
            profiles.classify(&[1.0, 0.0], 100, -20.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::TooShort
            }
        );
        assert_eq!(
            profiles.classify(&[1.0, 0.0], 1_000, -95.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::LowQuality
            }
        );
    }

    #[test]
    fn pitch_estimates_harmonic_signals_and_rejects_noise() {
        let config = ProfileConfig::default();
        for (frequency, expected_band) in [
            (100.0, PitchBand::Low),
            (150.0, PitchBand::Mid),
            (220.0, PitchBand::High),
            (300.0, PitchBand::High),
        ] {
            let info = pitch_band_with_config(&harmonic(frequency), &config).unwrap();
            assert_eq!(info.band, expected_band, "frequency {frequency}");
            assert!(
                ((info.f0_median_hz - frequency) / frequency).abs() < 0.05,
                "frequency {frequency}: estimated {}",
                info.f0_median_hz
            );
        }
        let mut state = 0x1234_5678u32;
        let noise: Vec<f32> = (0..SAMPLE_RATE * 2)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (state as i32 as f32) / i32::MAX as f32 * 0.2
            })
            .collect();
        assert!(pitch_band_with_config(&noise, &config).is_none());
    }

    #[test]
    fn profile_config_for_model_uses_calibrated_model_a_and_defaults_for_unknown() {
        let model_a = ProfileConfig::for_model(crate::fbank::MODEL_A_SHA256);
        assert!(model_a.validate().is_ok());
        assert_eq!(model_a.min_classify_voiced_ms, 2_000);
        assert!(model_a.owner_match_short.is_some());
        assert!(model_a.owner_match_long < 0.80);

        let unknown = ProfileConfig::for_model("unknown-sha");
        assert_eq!(unknown.owner_match, ProfileConfig::default().owner_match);
        assert_eq!(
            unknown.min_classify_voiced_ms,
            ProfileConfig::default().min_classify_voiced_ms
        );
    }

    #[test]
    fn profile_config_validate_rejects_out_of_bounds_and_misordered_thresholds() {
        let bad_bounds = ProfileConfig {
            owner_match: 1.0,
            ..ProfileConfig::default()
        };
        assert!(bad_bounds.validate().is_err());
        assert!(Profiles::try_new(bad_bounds).is_err());

        let bad_owner_floor = ProfileConfig {
            owner_grey_zone_floor: 0.85,
            ..ProfileConfig::default()
        };
        assert!(bad_owner_floor.validate().is_err());

        let bad_other_order = ProfileConfig {
            other_match: 0.85,
            candidate_match: 0.84,
            ..ProfileConfig::default()
        };
        assert!(bad_other_order.validate().is_err());

        let bad_refine = ProfileConfig {
            owner_match: 0.87,
            owner_match_long: 0.87,
            refine_match: 0.86,
            ..ProfileConfig::default()
        };
        assert!(bad_refine.validate().is_err());
    }

    #[test]
    fn length_dependent_owner_thresholds_and_disabled_short_bucket() {
        let config = ProfileConfig {
            min_classify_voiced_ms: 2_000,
            long_classify_voiced_ms: 4_000,
            owner_match_short: Some(0.54),
            owner_match_long: 0.58,
            owner_match: 0.58,
            owner_grey_zone_floor: 0.48,
            ..ProfileConfig::default()
        };
        let mut profiles = enrolled(config);
        // 0.56 passes short (2-4s) but is GreyZone for long (>=4s).
        let vec = [0.56f32, (1.0f32 - 0.56 * 0.56).sqrt()];
        assert_eq!(
            profiles.classify(&vec, 1_500, -20.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::TooShort
            }
        );
        assert!(matches!(
            profiles.classify(&vec, 2_500, -20.0),
            ProfileLabel::Owner { .. }
        ));
        assert_eq!(
            profiles.classify(&vec, 4_000, -20.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::GreyZone
            }
        );

        // If short bucket cannot meet criteria (None), 2-4s stays Unknown.
        let disabled_short = ProfileConfig {
            min_classify_voiced_ms: 2_000,
            long_classify_voiced_ms: 4_000,
            owner_match_short: None,
            owner_match_long: 0.58,
            owner_match: 0.58,
            owner_grey_zone_floor: 0.48,
            ..ProfileConfig::default()
        };
        let mut profiles = enrolled(disabled_short);
        assert_eq!(
            profiles.classify(&[1.0, 0.0], 2_500, -20.0),
            ProfileLabel::Unknown {
                reason: UnknownReason::TooShort
            }
        );
        assert!(matches!(
            profiles.classify(&[1.0, 0.0], 4_000, -20.0),
            ProfileLabel::Owner { .. }
        ));
    }
}
