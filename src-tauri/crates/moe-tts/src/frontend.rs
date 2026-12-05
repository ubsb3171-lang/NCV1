//! codeswitch.Mixer + speak.Speaker ရဲ့ စာသားပိုင်း: text -> model တစ်ခါ run ရမယ့် phoneme ids များ

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use regex::Regex;
use serde_json::Value;

use crate::english::EnglishG2p;
use crate::fst::BurmeseG2p;
use crate::numnorm::Numbers;
use crate::{textnorm, Paths, Result};

/// training က phoneme id အများဆုံး 400
const MAX_IDS: usize = 380;
const MAX_DEPTH: usize = 8;

pub(crate) fn read_json(path: &Path) -> Result<Value> {
    let text =
        std::fs::read_to_string(path).map_err(|e| format!("{} ဖတ်မရပါ: {e}", path.display()))?;
    serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("{}: {e}", path.display()))
}

pub(crate) fn config_path(model: &Path) -> PathBuf {
    let mut name = model.as_os_str().to_owned();
    name.push(".json");
    name.into()
}

#[derive(Debug, Default, PartialEq)]
pub struct Plan {
    /// sentence -> chunk -> ids
    pub sentences: Vec<Vec<Vec<i64>>>,
    pub skipped: Vec<String>,
}

pub struct Frontend {
    burmese: BurmeseG2p,
    english: EnglishG2p,
    numbers: Numbers,
    english_ids: HashMap<char, i64>,
    latin: Regex,
    strict: bool,
}

/// အလယ်နဲ့ အနီးဆုံး cut မှာ နှစ်ပိုင်းခွဲ (တစ်ဖက် ဗလာဆို None)
fn split_middle(chars: &[char], cuts: &[usize]) -> Option<(String, String)> {
    let middle = chars.len() / 2;
    let &cut = cuts.iter().min_by_key(|&&i| i.abs_diff(middle))?;
    let a: String = chars[..cut].iter().collect();
    let b: String = chars[cut..].iter().collect();
    let (a, b) = (textnorm::strip(&a), textnorm::strip(&b));
    (!a.is_empty() && !b.is_empty()).then(|| (a.to_string(), b.to_string()))
}

/// မြန်မာ syllable အစ: ဗျည်း၊ ရှေ့မှာ ္ မရှိ၊ နောက်မှာ ့?[်္] မလိုက်
fn syllable_starts(chars: &[char]) -> Vec<usize> {
    (1..chars.len())
        .filter(|&i| {
            let after = i + 1 + usize::from(chars.get(i + 1) == Some(&'\u{1037}'));
            matches!(
                chars[i],
                '\u{1000}'..='\u{1021}' | '\u{1023}'..='\u{1027}' | '\u{1029}' | '\u{102a}' | '\u{103f}'
            ) && chars[i - 1] != '\u{1039}'
                && !matches!(chars.get(after), Some('\u{103a}' | '\u{1039}'))
        })
        .collect()
}

impl Frontend {
    pub fn load(paths: &Paths, strict: bool) -> Result<Self> {
        let config = read_json(&config_path(&paths.model))?;
        let english_ids = config["phoneme_id_map"]
            .as_object()
            .ok_or("config မှာ phoneme_id_map မရှိပါ")?
            .iter()
            .filter_map(|(k, v)| {
                let mut chars = k.chars();
                match (chars.next(), chars.next()) {
                    (Some(c), None) => v[0].as_i64().map(|id| (c, id)),
                    _ => None,
                }
            })
            .collect();
        let word = r"[A-Za-z][A-Za-z'’\-]*";
        let latin = Regex::new(&format!("{word}(?:[ ]*[,.?!;:]?[ ]+{word})*[,.?!;:]?"))
            .map_err(|e| e.to_string())?;
        Ok(Self {
            burmese: BurmeseG2p::load(&paths.dir)?,
            english: EnglishG2p::load(&paths.dir.join("en_g2p_checkpoint20.npz"), &paths.cmudict)?,
            numbers: Numbers::new()?,
            english_ids,
            latin,
            strict,
        })
    }

    pub fn english(&self) -> &EnglishG2p {
        &self.english
    }

    /// Burmese အပိုင်းကို ids ထဲ ထည့်; မရရင် false
    fn push_burmese(&self, segment: &str, ids: &mut Vec<i64>) -> Result<bool> {
        let segment = segment.trim_matches(' ');
        if segment.is_empty() {
            return Ok(true);
        }
        let mut found = self.burmese.ids(segment)?;
        if found.is_none() && !self.strict {
            // မူရင်းမှာ ? ! , . : - စတာ ပါရင် စာကြောင်းလုံး အသံမထွက် -> ဖယ်ပြီး ထပ်စမ်း
            let plain = segment.replace(['?', '!', ',', '.', ';', ':', '\'', '\u{2019}', '-'], " ");
            if textnorm::gtext(&plain).is_empty() {
                return Ok(true);
            }
            found = self.burmese.ids(&plain)?;
        }
        match found {
            Some(x) => {
                ids.extend_from_slice(&x[2..x.len() - 1]);
                Ok(true)
            }
            None => Ok(false),
        }
    }

    /// Mixer.build: Burmese + English -> sequence တစ်ခု
    fn build(&self, text: &str) -> Result<Option<Vec<i64>>> {
        let text = textnorm::norm(text);
        let mut ids = vec![1, 0];
        let mut position = 0;
        for m in self.latin.find_iter(&text) {
            if !self.push_burmese(&text[position..m.start()], &mut ids)? {
                return Ok(None);
            }
            let before = ids.len();
            for token in self.english.phonemize(m.as_str()) {
                // map မှာ မရှိတဲ့ token (space , .) ကျော်
                if let Some(&id) = self.english_ids.get(&token) {
                    ids.extend([id, 0]);
                }
            }
            if ids.len() == before {
                return Ok(None);
            }
            position = m.end();
        }
        if !self.push_burmese(&text[position..], &mut ids)? {
            return Ok(None);
        }
        ids.push(2);
        Ok(Some(ids))
    }

    /// ရှည်လွန်းရင် ၊ , ; : (မရှိရင် space) မှာ အလယ်နားက ဖြတ်
    fn fit(
        &self,
        text: &str,
        depth: usize,
        plan: &mut Plan,
        out: &mut Vec<Vec<i64>>,
    ) -> Result<()> {
        if let Some(ids) = self.build(text)? {
            if ids.len() <= MAX_IDS {
                // [1,0,2] = ဖတ်စရာမရှိ (သင်္ကေတချည်း) -> lenient မှာ model ဆီ မပို့
                if self.strict || ids.len() > 3 {
                    out.push(ids);
                }
                return Ok(());
            }
            if depth < MAX_DEPTH {
                let chars: Vec<char> = text.chars().collect();
                let cuts_after = |pred: fn(char) -> bool| -> Vec<usize> {
                    (0..chars.len())
                        .filter(|&i| pred(chars[i]))
                        .map(|i| i + 1)
                        .collect()
                };
                let mut cuts = cuts_after(|c| matches!(c, '\u{104a}' | ',' | ';' | ':'));
                if cuts.is_empty() {
                    cuts = cuts_after(|c| c == ' ');
                }
                let mut halves = split_middle(&chars, &cuts);
                // lenient: ၊ / space မရှိတဲ့ စာရှည် (Python မှာ အသံမထွက်) -> syllable အစမှာ ဖြတ်
                if halves.is_none() && !self.strict {
                    halves = split_middle(&chars, &syllable_starts(&chars));
                }
                if let Some((a, b)) = halves {
                    self.fit(&a, depth + 1, plan, out)?;
                    return self.fit(&b, depth + 1, plan, out);
                }
            }
        }
        plan.skipped.push(text.to_string());
        Ok(())
    }

    pub fn plan(&self, text: &str) -> Result<Plan> {
        let words = self
            .numbers
            .normalize(&textnorm::clean(text), self.strict)?;
        let mut plan = Plan::default();
        for sentence in textnorm::sentences(&words) {
            let mut chunks = Vec::new();
            self.fit(&sentence, 0, &mut plan, &mut chunks)?;
            plan.sentences.push(chunks);
        }
        Ok(plan)
    }
}
