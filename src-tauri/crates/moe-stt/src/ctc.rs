//! greedy CTC: frame တိုင်း argmax -> ထပ်နေတာနဲ့ blank(0) ဖယ်

pub fn greedy_ids(logits: &[f32], vocab: usize) -> Vec<usize> {
    let mut ids = Vec::new();
    let mut prev = None;
    for frame in logits.chunks_exact(vocab) {
        // numpy argmax လို တန်းတူရင် ပထမတစ်ခုကို ယူ
        let mut best = 0;
        for (i, &v) in frame.iter().enumerate().skip(1) {
            if v > frame[best] {
                best = i;
            }
        }
        if Some(best) != prev && best != crate::tokenizer::BLANK {
            ids.push(best);
        }
        prev = Some(best);
    }
    ids
}
