//! tok.py ရဲ့ decode အပိုင်း port (encode က training အတွက်မို့ app မှာ မလို)
//! id 0..base-1 = vocab.json | base = word boundary | base+1..base+26 = a-z | base+27 = '

use std::collections::HashMap;
use std::path::Path;

use serde_json::Value;

use crate::Result;

pub const BLANK: usize = 0;

pub struct Tokenizer {
    id2tok: HashMap<usize, String>,
    space: usize,
}

impl Tokenizer {
    pub fn load(path: &Path) -> Result<Self> {
        let bytes = std::fs::read(path).map_err(|e| format!("{} ဖတ်မရပါ: {e}", path.display()))?;
        Self::from_json(&bytes)
    }

    pub fn from_json(bytes: &[u8]) -> Result<Self> {
        let mut v: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        if v.get("vocab")
            .is_some_and(|x| x.is_object() || x.is_array())
        {
            v = v["vocab"].take();
        }
        let bad = || "vocab.json format မသိပါ".to_string();
        let mut id2tok: HashMap<usize, String> = match &v {
            Value::Array(list) => list
                .iter()
                .enumerate()
                .map(|(i, t)| Ok((i, t.as_str().ok_or_else(bad)?.to_string())))
                .collect::<Result<_>>()?,
            Value::Object(map) if map.values().all(Value::is_u64) => map
                .iter()
                .map(|(t, i)| (i.as_u64().unwrap_or_default() as usize, t.clone()))
                .collect(),
            Value::Object(map) => map
                .iter()
                .map(|(i, t)| {
                    Ok((
                        i.parse().map_err(|_| bad())?,
                        t.as_str().ok_or_else(bad)?.to_string(),
                    ))
                })
                .collect::<Result<_>>()?,
            _ => return Err(bad()),
        };
        let base = id2tok.len();
        for (k, c) in ('a'..='z').enumerate() {
            id2tok.insert(base + 1 + k, c.to_string());
        }
        id2tok.insert(base + 27, "'".to_string());
        Ok(Self {
            id2tok,
            space: base,
        })
    }

    /// model output dimension (base + 28)
    pub fn size(&self) -> usize {
        self.space + 28
    }

    pub fn decode(&self, ids: &[usize]) -> String {
        let mut raw = String::new();
        for &id in ids.iter().filter(|&&id| id != BLANK) {
            if id == self.space {
                raw.push(' ');
            } else if let Some(t) = self.id2tok.get(&id) {
                raw.push_str(t);
            }
        }
        // re.sub(" +", " ").strip()
        let mut out = String::with_capacity(raw.len());
        for c in raw.chars() {
            if !(c == ' ' && out.ends_with(' ')) {
                out.push(c);
            }
        }
        // Python str.strip() က U+001C..U+001F ကိုပါ whitespace လို့ ယူတယ်
        out.trim_matches(|c: char| c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c))
            .to_string()
    }
}
