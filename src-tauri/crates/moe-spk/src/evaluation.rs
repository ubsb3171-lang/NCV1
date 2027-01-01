use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};

pub const UNVALIDATED_CAVEAT: &str = "UNVALIDATED: calibrated on clean, female-only, single-session SLR80 read speech; household members and children score higher against the owner than unrelated adult SLR80 speakers; not validated on owner recordings.";

#[derive(Clone, Debug)]
pub struct EvaluationRow {
    pub speaker: String,
    pub role: String,
    pub source: String,
    pub split: String,
    pub duration_s: f64,
    pub embedding: Vec<f64>,
}

#[derive(Clone, Debug)]
pub struct WilsonInterval {
    pub lower: f64,
    pub upper: f64,
}

#[derive(Clone, Debug)]
pub struct FoldReport {
    pub calibration_fold: usize,
    pub reported_fold: usize,
    pub threshold: f64,
    pub eer: f64,
    pub genuine_count: usize,
    pub impostor_count: usize,
    pub owner_accept_rate: f64,
    pub false_accept_rate: f64,
    pub owner_accept_interval: WilsonInterval,
    pub false_accept_interval: WilsonInterval,
}

#[derive(Clone, Debug)]
pub struct BucketReport {
    pub threshold: f64,
    pub calibrated_threshold: Option<f64>,
    pub held_out_folds: Vec<FoldReport>,
    pub eer: f64,
    pub genuine_count: usize,
    pub impostor_count: usize,
    pub owner_accept_rate: f64,
    pub false_accept_rate: f64,
    pub owner_accept_interval: WilsonInterval,
    pub false_accept_interval: WilsonInterval,
    pub current_threshold: f64,
    pub current_metrics: ThresholdMetrics,
    pub proposed_metrics: ThresholdMetrics,
}

#[derive(Clone, Debug)]
pub struct ThresholdMetrics {
    pub threshold: f64,
    pub frr: f64,
    pub far: f64,
    pub same_speaker: ScoreSummary,
    pub different_speaker: ScoreSummary,
}

#[derive(Clone, Debug)]
pub struct ScoreSummary {
    pub count: usize,
    pub mean: f64,
    pub p50: f64,
    pub p95: f64,
    pub min: f64,
    pub max: f64,
}

#[derive(Clone, Debug)]
pub struct OwnerRecorderRow {
    pub speaker: String,
    pub duration_s: f64,
    pub bucket: String,
    pub fold: usize,
}

#[derive(Clone, Debug)]
pub struct EvaluationReport {
    pub folds: Vec<FoldReport>,
    pub length_buckets: BTreeMap<String, BucketReport>,
    pub owner_recorder_row: Option<OwnerRecorderRow>,
}

impl EvaluationReport {
    pub fn to_json(&self) -> Value {
        let folds = self.folds.iter().map(fold_json).collect::<Vec<_>>();
        let buckets = self
            .length_buckets
            .iter()
            .map(|(name, bucket)| {
                (
                    name.clone(),
                    json!({
                        "threshold": bucket.threshold,
                        "calibratedThreshold": bucket.calibrated_threshold,
                        "heldOutFolds": bucket.held_out_folds.iter().map(fold_json).collect::<Vec<_>>(),
                        "eer": bucket.eer,
                        "genuineCount": bucket.genuine_count,
                        "impostorCount": bucket.impostor_count,
                        "ownerAcceptRate": bucket.owner_accept_rate,
                        "falseAcceptRate": bucket.false_accept_rate,
                        "ownerAcceptInterval": interval_json(&bucket.owner_accept_interval),
                        "falseAcceptInterval": interval_json(&bucket.false_accept_interval),
                        "currentThreshold": bucket.current_threshold,
                        "currentMetrics": threshold_metrics_json(&bucket.current_metrics),
                        "proposedMetrics": threshold_metrics_json(&bucket.proposed_metrics),
                    }),
                )
            })
            .collect::<serde_json::Map<String, Value>>();
        let owner = self.owner_recorder_row.as_ref().map(|row| {
            json!({
                "speaker": row.speaker,
                "durationS": row.duration_s,
                "bucket": row.bucket,
                "fold": row.fold,
            })
        });
        json!({
            "caveat": UNVALIDATED_CAVEAT,
            "folds": folds,
            "lengthBuckets": buckets,
            "ownerRecorderRow": owner,
        })
    }
}

fn fold_json(fold: &FoldReport) -> Value {
    json!({
        "calibrationFold": fold.calibration_fold,
        "reportedFold": fold.reported_fold,
        "threshold": fold.threshold,
        "eer": fold.eer,
        "genuineCount": fold.genuine_count,
        "impostorCount": fold.impostor_count,
        "ownerAcceptRate": fold.owner_accept_rate,
        "falseAcceptRate": fold.false_accept_rate,
        "ownerAcceptInterval": interval_json(&fold.owner_accept_interval),
        "falseAcceptInterval": interval_json(&fold.false_accept_interval),
    })
}

fn interval_json(interval: &WilsonInterval) -> Value {
    json!({
        "lower": interval.lower,
        "upper": interval.upper,
    })
}

fn threshold_metrics_json(metrics: &ThresholdMetrics) -> Value {
    json!({
        "threshold": metrics.threshold,
        "frr": metrics.frr,
        "far": metrics.far,
        "sameSpeaker": score_summary_json(&metrics.same_speaker),
        "differentSpeaker": score_summary_json(&metrics.different_speaker),
    })
}

fn score_summary_json(summary: &ScoreSummary) -> Value {
    json!({
        "count": summary.count,
        "mean": summary.mean,
        "p50": summary.p50,
        "p95": summary.p95,
        "min": summary.min,
        "max": summary.max,
    })
}

pub fn wilson_interval(successes: usize, trials: usize) -> WilsonInterval {
    if trials == 0 {
        return WilsonInterval {
            lower: 0.0,
            upper: 0.0,
        };
    }
    let z = 1.96;
    let successes = successes.min(trials) as f64;
    let trials = trials as f64;
    let proportion = successes / trials;
    let denominator = 1.0 + z * z / trials;
    let center = (proportion + z * z / (2.0 * trials)) / denominator;
    let margin = z * ((proportion * (1.0 - proportion) + z * z / (4.0 * trials)) / trials).sqrt()
        / denominator;
    WilsonInterval {
        lower: (center - margin).clamp(0.0, 1.0),
        upper: (center + margin).clamp(0.0, 1.0),
    }
}

pub fn speaker_disjoint_folds(rows: &[EvaluationRow]) -> Vec<Vec<String>> {
    let speakers = rows
        .iter()
        .map(|row| row.speaker.as_str())
        .collect::<BTreeSet<_>>();
    let mut folds = vec![Vec::new(), Vec::new()];
    for (index, speaker) in speakers.iter().copied().enumerate() {
        folds[index % 2].push(speaker.to_owned());
    }
    folds
}

pub fn evaluate_rows(rows: &[EvaluationRow]) -> Result<EvaluationReport, String> {
    evaluate_rows_at_threshold(rows, 0.80)
}

pub fn evaluate_rows_at_threshold(
    rows: &[EvaluationRow],
    current_threshold: f64,
) -> Result<EvaluationReport, String> {
    if rows.is_empty() {
        return Err("evaluation requires at least one row".to_owned());
    }
    validate_rows(rows)?;
    let folds = speaker_disjoint_folds(rows);
    if folds.iter().any(Vec::is_empty) {
        return Err("speaker-disjoint evaluation requires speakers in both folds".to_owned());
    }

    let mut reports = Vec::with_capacity(2);
    for calibration_fold in 0..2 {
        let reported_fold = 1 - calibration_fold;
        let threshold = calibration_threshold(rows, &folds[calibration_fold])?;
        let report = fold_report(rows, &folds[reported_fold], threshold)?;
        reports.push(FoldReport {
            calibration_fold,
            reported_fold,
            threshold,
            eer: report.eer,
            genuine_count: report.genuine_count,
            impostor_count: report.impostor_count,
            owner_accept_rate: report.owner_accept_rate,
            false_accept_rate: report.false_accept_rate,
            owner_accept_interval: report.owner_accept_interval,
            false_accept_interval: report.false_accept_interval,
        });
    }

    let mut length_buckets = BTreeMap::new();
    for bucket in ["first_2s", "first_4s", "full"] {
        let bucket_rows = rows
            .iter()
            .filter(|row| {
                row.split == "enroll"
                    || (row.split == "test" && bucket_for_duration(row.duration_s) == bucket)
            })
            .cloned()
            .collect::<Vec<_>>();
        if bucket_rows.iter().all(|row| row.split != "test") {
            continue;
        }
        let bucket_folds = speaker_disjoint_folds(&bucket_rows);
        if bucket_folds.iter().any(Vec::is_empty) {
            continue;
        }
        let threshold = calibration_threshold(&bucket_rows, &bucket_folds[0])?;
        let report = fold_report(&bucket_rows, &bucket_folds[1], threshold)?;
        let (genuine0, impostor0) = score_pairs(&bucket_rows, &bucket_folds[0])?;
        let (genuine1, impostor1) = score_pairs(&bucket_rows, &bucket_folds[1])?;
        let calibrated_threshold =
            lowest_two_fold_threshold(&genuine0, &impostor0, &genuine1, &impostor1, 0.01, 0.95);
        let held_out_folds = if let Some(calibrated) = calibrated_threshold {
            let fold0 = fold_report(&bucket_rows, &bucket_folds[0], calibrated)?;
            let fold1 = fold_report(&bucket_rows, &bucket_folds[1], calibrated)?;
            vec![
                FoldReport {
                    calibration_fold: 1,
                    reported_fold: 0,
                    threshold: calibrated,
                    eer: fold0.eer,
                    genuine_count: fold0.genuine_count,
                    impostor_count: fold0.impostor_count,
                    owner_accept_rate: fold0.owner_accept_rate,
                    false_accept_rate: fold0.false_accept_rate,
                    owner_accept_interval: fold0.owner_accept_interval,
                    false_accept_interval: fold0.false_accept_interval,
                },
                FoldReport {
                    calibration_fold: 0,
                    reported_fold: 1,
                    threshold: calibrated,
                    eer: fold1.eer,
                    genuine_count: fold1.genuine_count,
                    impostor_count: fold1.impostor_count,
                    owner_accept_rate: fold1.owner_accept_rate,
                    false_accept_rate: fold1.false_accept_rate,
                    owner_accept_interval: fold1.owner_accept_interval,
                    false_accept_interval: fold1.false_accept_interval,
                },
            ]
        } else {
            Vec::new()
        };
        let current_metrics = threshold_metrics(current_threshold, &genuine1, &impostor1);
        let proposed_metrics = threshold_metrics_for_far(&genuine1, &impostor1, 0.01)?;
        length_buckets.insert(
            bucket.to_owned(),
            BucketReport {
                threshold,
                calibrated_threshold,
                held_out_folds,
                eer: report.eer,
                genuine_count: report.genuine_count,
                impostor_count: report.impostor_count,
                owner_accept_rate: report.owner_accept_rate,
                false_accept_rate: report.false_accept_rate,
                owner_accept_interval: report.owner_accept_interval,
                false_accept_interval: report.false_accept_interval,
                current_threshold,
                current_metrics,
                proposed_metrics,
            },
        );
    }

    let owner_recorder_row = rows
        .iter()
        .find(|row| row.source == "owner-recorder")
        .map(|row| {
            let fold = if folds[0].iter().any(|speaker| speaker == &row.speaker) {
                0
            } else {
                1
            };
            OwnerRecorderRow {
                speaker: row.speaker.clone(),
                duration_s: row.duration_s,
                bucket: bucket_for_duration(row.duration_s).to_owned(),
                fold,
            }
        });

    Ok(EvaluationReport {
        folds: reports,
        length_buckets,
        owner_recorder_row,
    })
}

fn validate_rows(rows: &[EvaluationRow]) -> Result<(), String> {
    let mut dimension = None;
    for row in rows {
        if row.speaker.is_empty() || row.role.is_empty() || row.source.is_empty() {
            return Err("evaluation row has an empty speaker, role or source".to_owned());
        }
        if row.duration_s <= 0.0 || !row.duration_s.is_finite() {
            return Err(format!("invalid duration for speaker {}", row.speaker));
        }
        if row.embedding.is_empty() || row.embedding.iter().any(|value| !value.is_finite()) {
            return Err(format!("invalid embedding for speaker {}", row.speaker));
        }
        match dimension {
            Some(value) if value != row.embedding.len() => {
                return Err("evaluation rows have different embedding dimensions".to_owned())
            }
            None => dimension = Some(row.embedding.len()),
            _ => {}
        }
    }
    Ok(())
}

fn calibration_threshold(rows: &[EvaluationRow], speakers: &[String]) -> Result<f64, String> {
    let (genuine, impostor) = score_pairs(rows, speakers)?;
    Ok(eer_and_threshold(&genuine, &impostor)?.1)
}

fn fold_report(
    rows: &[EvaluationRow],
    speakers: &[String],
    threshold: f64,
) -> Result<MetricReport, String> {
    let (genuine, impostor) = score_pairs(rows, speakers)?;
    let accepted_genuine = genuine.iter().filter(|score| **score >= threshold).count();
    let accepted_impostor = impostor.iter().filter(|score| **score >= threshold).count();
    let owner_accept_rate = accepted_genuine as f64 / genuine.len() as f64;
    let false_accept_rate = accepted_impostor as f64 / impostor.len() as f64;
    let eer = ((1.0 - owner_accept_rate) + false_accept_rate) / 2.0;
    Ok(MetricReport {
        eer,
        genuine_count: genuine.len(),
        impostor_count: impostor.len(),
        owner_accept_rate,
        false_accept_rate,
        owner_accept_interval: wilson_interval(accepted_genuine, genuine.len()),
        false_accept_interval: wilson_interval(accepted_impostor, impostor.len()),
    })
}

fn threshold_metrics(threshold: f64, genuine: &[f64], impostor: &[f64]) -> ThresholdMetrics {
    let accepted_genuine = genuine.iter().filter(|score| **score >= threshold).count();
    let accepted_impostor = impostor.iter().filter(|score| **score >= threshold).count();
    ThresholdMetrics {
        threshold,
        frr: 1.0 - accepted_genuine as f64 / genuine.len() as f64,
        far: accepted_impostor as f64 / impostor.len() as f64,
        same_speaker: score_summary(genuine),
        different_speaker: score_summary(impostor),
    }
}

fn threshold_metrics_for_far(
    genuine: &[f64],
    impostor: &[f64],
    far_target: f64,
) -> Result<ThresholdMetrics, String> {
    if genuine.is_empty() || impostor.is_empty() {
        return Err("threshold proposal requires genuine and impostor scores".to_owned());
    }
    let mut thresholds = genuine.iter().chain(impostor).copied().collect::<Vec<_>>();
    thresholds.sort_by(f64::total_cmp);
    thresholds.dedup_by(|left, right| (*left - *right).abs() <= f64::EPSILON);
    let midpoints = thresholds
        .windows(2)
        .map(|pair| (pair[0] + pair[1]) / 2.0)
        .collect::<Vec<_>>();
    thresholds.extend(midpoints);
    thresholds.sort_by(f64::total_cmp);

    let mut proposed = None;
    for threshold in thresholds {
        let metrics = threshold_metrics(threshold, genuine, impostor);
        if metrics.far <= far_target
            && proposed
                .as_ref()
                .is_none_or(|best: &ThresholdMetrics| metrics.frr < best.frr)
        {
            proposed = Some(metrics);
        }
    }
    proposed.ok_or_else(|| format!("no threshold reaches FAR <= {far_target:.4}"))
}

fn lowest_two_fold_threshold(
    genuine0: &[f64],
    impostor0: &[f64],
    genuine1: &[f64],
    impostor1: &[f64],
    max_far: f64,
    min_owner_accept: f64,
) -> Option<f64> {
    let mut candidates = genuine0
        .iter()
        .chain(impostor0)
        .chain(genuine1)
        .chain(impostor1)
        .copied()
        .collect::<Vec<_>>();
    candidates.sort_by(f64::total_cmp);
    candidates.dedup_by(|left, right| (*left - *right).abs() <= f64::EPSILON);
    candidates.into_iter().find(|&threshold| {
        let acc0 =
            genuine0.iter().filter(|s| **s >= threshold).count() as f64 / genuine0.len() as f64;
        let far0 =
            impostor0.iter().filter(|s| **s >= threshold).count() as f64 / impostor0.len() as f64;
        let acc1 =
            genuine1.iter().filter(|s| **s >= threshold).count() as f64 / genuine1.len() as f64;
        let far1 =
            impostor1.iter().filter(|s| **s >= threshold).count() as f64 / impostor1.len() as f64;
        far0 <= max_far && acc0 >= min_owner_accept && far1 <= max_far && acc1 >= min_owner_accept
    })
}

fn score_summary(scores: &[f64]) -> ScoreSummary {
    let mut values = scores.to_vec();
    values.sort_by(f64::total_cmp);
    let count = values.len();
    let mean = values.iter().sum::<f64>() / count as f64;
    ScoreSummary {
        count,
        mean,
        p50: percentile(&values, 0.50),
        p95: percentile(&values, 0.95),
        min: values.first().copied().unwrap_or(f64::NAN),
        max: values.last().copied().unwrap_or(f64::NAN),
    }
}

fn percentile(values: &[f64], percentile: f64) -> f64 {
    let index = ((values.len() as f64 * percentile).ceil() as usize)
        .saturating_sub(1)
        .min(values.len().saturating_sub(1));
    values.get(index).copied().unwrap_or(f64::NAN)
}

#[derive(Clone, Debug)]
struct MetricReport {
    eer: f64,
    genuine_count: usize,
    impostor_count: usize,
    owner_accept_rate: f64,
    false_accept_rate: f64,
    owner_accept_interval: WilsonInterval,
    false_accept_interval: WilsonInterval,
}

fn score_pairs(
    rows: &[EvaluationRow],
    speakers: &[String],
) -> Result<(Vec<f64>, Vec<f64>), String> {
    let mut genuine = Vec::new();
    let mut impostor = Vec::new();
    for target in speakers {
        let enroll = rows
            .iter()
            .filter(|row| row.speaker == *target && row.split == "enroll")
            .collect::<Vec<_>>();
        if enroll.is_empty() {
            continue;
        }
        let centroid = normalized_mean(&enroll)?;
        let tests = rows
            .iter()
            .filter(|row| {
                row.speaker == *target && row.split == "test" && row.source != "owner-recorder"
            })
            .collect::<Vec<_>>();
        for test in tests {
            genuine.push(cosine(&centroid, &test.embedding)?);
        }
        for other in rows.iter().filter(|row| {
            row.split == "test"
                && row.source != "owner-recorder"
                && speakers.iter().any(|speaker| speaker == &row.speaker)
                && row.speaker != *target
        }) {
            impostor.push(cosine(&centroid, &other.embedding)?);
        }
    }
    if genuine.is_empty() || impostor.is_empty() {
        return Err("evaluation fold needs genuine and impostor test rows".to_owned());
    }
    Ok((genuine, impostor))
}

fn normalized_mean(rows: &[&EvaluationRow]) -> Result<Vec<f64>, String> {
    let dimension = rows[0].embedding.len();
    let mut mean = vec![0.0; dimension];
    for row in rows {
        for (index, value) in row.embedding.iter().enumerate() {
            mean[index] += value;
        }
    }
    let count = rows.len() as f64;
    for value in &mut mean {
        *value /= count;
    }
    normalize(&mean)
}

fn normalize(values: &[f64]) -> Result<Vec<f64>, String> {
    let norm = values.iter().map(|value| value * value).sum::<f64>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return Err("cannot normalize a zero or invalid embedding".to_owned());
    }
    Ok(values.iter().map(|value| value / norm).collect())
}

fn cosine(left: &[f64], right: &[f64]) -> Result<f64, String> {
    if left.len() != right.len() {
        return Err("embedding dimensions differ".to_owned());
    }
    let left_norm = left.iter().map(|value| value * value).sum::<f64>().sqrt();
    let right_norm = right.iter().map(|value| value * value).sum::<f64>().sqrt();
    if left_norm <= 0.0 || right_norm <= 0.0 {
        return Err("cannot score a zero embedding".to_owned());
    }
    Ok(left.iter().zip(right).map(|(a, b)| a * b).sum::<f64>() / (left_norm * right_norm))
}

fn eer_and_threshold(genuine: &[f64], impostor: &[f64]) -> Result<(f64, f64), String> {
    if genuine.is_empty() || impostor.is_empty() {
        return Err("EER requires genuine and impostor scores".to_owned());
    }
    let mut thresholds = genuine.iter().chain(impostor).copied().collect::<Vec<_>>();
    thresholds.sort_by(f64::total_cmp);
    thresholds.dedup_by(|left, right| (*left - *right).abs() <= f64::EPSILON);
    let midpoints = thresholds
        .windows(2)
        .map(|pair| (pair[0] + pair[1]) / 2.0)
        .collect::<Vec<_>>();
    thresholds.extend(midpoints);
    thresholds.sort_by(f64::total_cmp);
    let mut best = (f64::INFINITY, f64::INFINITY, f64::NAN);
    for threshold in thresholds {
        let frr = genuine.iter().filter(|score| **score < threshold).count() as f64
            / genuine.len() as f64;
        let far = impostor.iter().filter(|score| **score >= threshold).count() as f64
            / impostor.len() as f64;
        let distance = (frr - far).abs();
        if distance < best.0 {
            best = (distance, (frr + far) / 2.0, threshold);
        }
    }
    Ok((best.1, best.2))
}

fn bucket_for_duration(duration_s: f64) -> &'static str {
    if duration_s <= 2.0 {
        "first_2s"
    } else if duration_s <= 4.0 {
        "first_4s"
    } else {
        "full"
    }
}

#[cfg(test)]
mod tests {
    use super::{
        evaluate_rows, evaluate_rows_at_threshold, speaker_disjoint_folds, wilson_interval,
        EvaluationRow,
    };

    fn row(
        speaker: &str,
        split: &str,
        source: &str,
        duration_s: f64,
        embedding: Vec<f64>,
    ) -> EvaluationRow {
        EvaluationRow {
            speaker: speaker.to_owned(),
            role: if speaker == "owner" {
                "owner".to_owned()
            } else {
                "other".to_owned()
            },
            source: source.to_owned(),
            split: split.to_owned(),
            duration_s,
            embedding,
        }
    }

    fn rows() -> Vec<EvaluationRow> {
        let mut rows = Vec::new();
        for (index, speaker) in ["a", "b", "c", "d"].into_iter().enumerate() {
            let vector = if index < 2 {
                vec![1.0, 0.0]
            } else {
                vec![0.0, 1.0]
            };
            rows.push(row(speaker, "enroll", "slr80", 20.0, vector.clone()));
            rows.push(row(speaker, "test", "slr80", 2.0, vector.clone()));
            rows.push(row(speaker, "test", "slr80", 4.0, vector.clone()));
            rows.push(row(speaker, "test", "slr80", 8.0, vector));
        }
        rows.push(row("owner", "test", "owner-recorder", 2.0, vec![1.0, 0.0]));
        rows
    }

    #[test]
    fn speaker_disjoint_two_fold_assignments_have_no_speaker_overlap() {
        let folds = speaker_disjoint_folds(&rows());
        assert_eq!(folds.len(), 2);
        assert!(folds[0].iter().all(|speaker| !folds[1].contains(speaker)));
        assert!(folds[1].iter().all(|speaker| !folds[0].contains(speaker)));
        assert_eq!(
            folds.iter().map(Vec::len).sum::<usize>(),
            5,
            "the owner-recorder row must remain in the owner speaker fold"
        );
    }

    #[test]
    fn two_fold_report_uses_calibration_threshold_on_the_other_fold() {
        let report = evaluate_rows(&rows()).unwrap();
        assert_eq!(report.folds.len(), 2);
        assert_eq!(report.folds[0].calibration_fold, 0);
        assert_eq!(report.folds[0].reported_fold, 1);
        assert_eq!(report.folds[1].calibration_fold, 1);
        assert_eq!(report.folds[1].reported_fold, 0);
        assert!(report.folds.iter().all(|fold| fold.eer == 0.0));
        assert!(report.folds.iter().all(|fold| fold.genuine_count > 0));
        assert!(report.folds.iter().all(|fold| fold.impostor_count > 0));
    }

    #[test]
    fn length_buckets_and_owner_recorder_row_are_reported() {
        let report = evaluate_rows(&rows()).unwrap();
        assert_eq!(
            report
                .length_buckets
                .keys()
                .map(String::as_str)
                .collect::<Vec<_>>(),
            vec!["first_2s", "first_4s", "full"]
        );
        let owner = report.owner_recorder_row.unwrap();
        assert_eq!(owner.speaker, "owner");
        assert_eq!(owner.duration_s, 2.0);
        assert_eq!(owner.bucket, "first_2s");
        assert!(owner.fold <= 1);
    }

    #[test]
    fn current_threshold_metrics_and_far_target_proposal_are_reported() {
        let report = evaluate_rows_at_threshold(&rows(), 0.80).unwrap();
        let bucket = &report.length_buckets["first_2s"];
        assert_eq!(bucket.current_threshold, 0.80);
        assert_eq!(bucket.current_metrics.frr, 0.0);
        assert_eq!(bucket.current_metrics.far, 0.0);
        assert_eq!(bucket.current_metrics.same_speaker.mean, 1.0);
        assert_eq!(bucket.current_metrics.different_speaker.mean, 0.0);
        assert_eq!(bucket.proposed_metrics.threshold, 0.5);
        assert_eq!(bucket.proposed_metrics.frr, 0.0);
        assert_eq!(bucket.proposed_metrics.far, 0.0);
    }

    #[test]
    fn wilson_interval_covers_a_50_percent_rate() {
        let interval = wilson_interval(50, 100);
        assert!(interval.lower > 0.40 && interval.lower < 0.41);
        assert!(interval.upper > 0.59 && interval.upper < 0.60);
    }

    #[test]
    fn calibrated_bucket_threshold_requires_both_folds_and_reports_caveat() {
        let report = evaluate_rows(&rows()).unwrap();
        let json = report.to_json();
        assert!(json["caveat"].as_str().unwrap().contains("UNVALIDATED"));
        let bucket = &report.length_buckets["first_2s"];
        assert!(bucket.calibrated_threshold.is_some());
        assert_eq!(bucket.held_out_folds.len(), 2);

        // When one fold's impostors score higher than its genuine samples, no threshold passes both.
        let impossible = vec![
            row("a", "enroll", "slr80", 20.0, vec![1.0, 0.0]),
            row("a", "test", "slr80", 2.0, vec![0.0, 1.0]),
            row("c", "enroll", "slr80", 20.0, vec![0.0, 1.0]),
            row("c", "test", "slr80", 2.0, vec![1.0, 0.0]),
            row("b", "enroll", "slr80", 20.0, vec![1.0, 0.0]),
            row("b", "test", "slr80", 2.0, vec![1.0, 0.0]),
            row("d", "enroll", "slr80", 20.0, vec![0.0, 1.0]),
            row("d", "test", "slr80", 2.0, vec![0.0, 1.0]),
        ];
        let impossible_report = evaluate_rows(&impossible).unwrap();
        assert!(impossible_report.length_buckets["first_2s"]
            .calibrated_threshold
            .is_none());
    }
}
