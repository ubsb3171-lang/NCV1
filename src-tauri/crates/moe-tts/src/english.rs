//! en_g2p.py ရဲ့ port: CMUdict -> မရှိရင် GRU (g2p-en weights) -> IPA characters
//! prosody features မထုတ်ပါ (speak.py default နဲ့ training က zero သုံး)

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

use crate::Result;

const FUNCTION_WORDS: &str = "a an the i me my mine myself you your yours yourself he him his himself she her hers herself it its \
itself we us our ours ourselves they them their theirs themselves am is are was were be been being have has had \
having do does did will would shall should can could may might must at by for from in of on to with about after \
before between into through under and but or nor so yet if";

const PHONES: [&str; 74] = [
    "<pad>", "<unk>", "<s>", "</s>", "AA0", "AA1", "AA2", "AE0", "AE1", "AE2", "AH0", "AH1", "AH2",
    "AO0", "AO1", "AO2", "AW0", "AW1", "AW2", "AY0", "AY1", "AY2", "B", "CH", "D", "DH", "EH0",
    "EH1", "EH2", "ER0", "ER1", "ER2", "EY0", "EY1", "EY2", "F", "G", "HH", "IH0", "IH1", "IH2",
    "IY0", "IY1", "IY2", "JH", "K", "L", "M", "N", "NG", "OW0", "OW1", "OW2", "OY0", "OY1", "OY2",
    "P", "R", "S", "SH", "T", "TH", "UH0", "UH1", "UH2", "UW", "UW0", "UW1", "UW2", "V", "W", "Y",
    "Z", "ZH",
];
const END: usize = 3;

fn arpa_to_ipa(base: &str) -> &'static str {
    match base {
        "AA" => "ɑ",
        "AE" => "æ",
        "AH" => "ʌ",
        "AO" => "ɔː",
        "AW" => "aʊ",
        "AY" => "aɪ",
        "B" => "b",
        "CH" => "tʃ",
        "D" => "d",
        "DH" => "ð",
        "EH" => "ɛ",
        "ER" => "ɚ",
        "EY" => "eɪ",
        "F" => "f",
        "G" => "ɡ",
        "HH" => "h",
        "IH" => "ɪ",
        "IY" => "iː",
        "JH" => "dʒ",
        "K" => "k",
        "L" => "l",
        "M" => "m",
        "N" => "n",
        "NG" => "ŋ",
        "OW" => "oʊ",
        "OY" => "ɔɪ",
        "P" => "p",
        "R" => "ɹ",
        "S" => "s",
        "SH" => "ʃ",
        "T" => "t",
        "TH" => "θ",
        "UH" => "ʊ",
        "UW" => "uː",
        "V" => "v",
        "W" => "w",
        "Y" => "j",
        "Z" => "z",
        "ZH" => "ʒ",
        _ => "",
    }
}

struct Tensor {
    cols: usize,
    data: Vec<f32>,
}

impl Tensor {
    fn row(&self, i: usize) -> &[f32] {
        &self.data[i * self.cols..(i + 1) * self.cols]
    }
    /// self @ x + bias
    fn affine(&self, x: &[f32], bias: &[f32]) -> Vec<f32> {
        self.data
            .chunks_exact(self.cols)
            .zip(bias)
            .map(|(row, b)| row.iter().zip(x).map(|(w, v)| w * v).sum::<f32>() + b)
            .collect()
    }
}

fn read_npy(bytes: &[u8], dims: &[usize]) -> Result<Vec<f32>> {
    if bytes.len() < 10 || &bytes[..6] != b"\x93NUMPY" || bytes[6] != 1 {
        return Err("npy v1 မဟုတ်ပါ".into());
    }
    let end = 10 + u16::from_le_bytes([bytes[8], bytes[9]]) as usize;
    let header = bytes
        .get(10..end)
        .and_then(|h| std::str::from_utf8(h).ok())
        .ok_or("npy header ပျက်နေပါတယ်")?;
    let shape = match dims {
        [n] => format!("({n},)"),
        [r, c] => format!("({r}, {c})"),
        _ => return Err("shape မထောက်ပံ့ပါ".into()),
    };
    if !header.contains("'<f4'")
        || !header.contains("'fortran_order': False")
        || !header.contains(&shape)
    {
        return Err(format!("npy မျှော်လင့်တာ float32 {shape}, ရတာ {header}"));
    }
    let body = &bytes[end..];
    if body.len() != dims.iter().product::<usize>() * 4 {
        return Err("npy data အရွယ်အစား မကိုက်ပါ".into());
    }
    Ok(body
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect())
}

const HIDDEN: usize = 256;

struct Gru {
    wi: Tensor,
    wh: Tensor,
    bi: Vec<f32>,
    bh: Vec<f32>,
}

impl Gru {
    fn step(&self, x: &[f32], h: &[f32]) -> Vec<f32> {
        let gi = self.wi.affine(x, &self.bi);
        let gh = self.wh.affine(h, &self.bh);
        let sigmoid = |v: f32| 1.0 / (1.0 + (-v).exp());
        (0..HIDDEN)
            .map(|j| {
                let r = sigmoid(gi[j] + gh[j]);
                let z = sigmoid(gi[HIDDEN + j] + gh[HIDDEN + j]);
                let n = (gi[2 * HIDDEN + j] + r * gh[2 * HIDDEN + j]).tanh();
                (1.0 - z) * n + z * h[j]
            })
            .collect()
    }
}

pub struct EnglishG2p {
    /// word -> "HH AH0 L OW1" (memory သက်သာအောင် သုံးမှ ခွဲ)
    dict: HashMap<Box<str>, Box<str>>,
    enc_emb: Tensor,
    encoder: Gru,
    dec_emb: Tensor,
    decoder: Gru,
    fc: Tensor,
    fc_bias: Vec<f32>,
}

impl EnglishG2p {
    pub fn load(weights: &Path, cmudict: &Path) -> Result<Self> {
        let open_error = |p: &Path, e: std::io::Error| format!("{} ဖတ်မရပါ: {e}", p.display());
        let text = std::fs::read_to_string(cmudict).map_err(|e| open_error(cmudict, e))?;
        let mut dict: HashMap<Box<str>, Box<str>> = HashMap::new();
        for line in text.lines() {
            let entry = line.split('#').next().unwrap_or("").trim();
            let Some((mut word, phones)) = entry.split_once(' ') else {
                continue;
            };
            // "read(2)" -> "read"
            if let Some((stem, n)) = word.strip_suffix(')').and_then(|w| w.rsplit_once('(')) {
                if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) {
                    word = stem;
                }
            }
            // ပထမ အသံထွက်ပဲ သုံး
            dict.entry(word.into()).or_insert_with(|| phones.into());
        }

        let file = std::fs::File::open(weights).map_err(|e| open_error(weights, e))?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        let mut array = |name: &str, dims: &[usize]| -> Result<Vec<f32>> {
            let mut entry = archive
                .by_name(&format!("{name}.npy"))
                .map_err(|e| format!("{name}: {e}"))?;
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            read_npy(&bytes, dims)
        };
        let mut matrix = |name: &str, rows: usize| -> Result<Tensor> {
            Ok(Tensor {
                cols: HIDDEN,
                data: array(name, &[rows, HIDDEN])?,
            })
        };
        let enc_emb = matrix("enc_emb", 29)?;
        let enc_wi = matrix("enc_w_ih", 3 * HIDDEN)?;
        let enc_wh = matrix("enc_w_hh", 3 * HIDDEN)?;
        let dec_emb = matrix("dec_emb", PHONES.len())?;
        let dec_wi = matrix("dec_w_ih", 3 * HIDDEN)?;
        let dec_wh = matrix("dec_w_hh", 3 * HIDDEN)?;
        let fc = matrix("fc_w", PHONES.len())?;
        let encoder = Gru {
            wi: enc_wi,
            wh: enc_wh,
            bi: array("enc_b_ih", &[3 * HIDDEN])?,
            bh: array("enc_b_hh", &[3 * HIDDEN])?,
        };
        let decoder = Gru {
            wi: dec_wi,
            wh: dec_wh,
            bi: array("dec_b_ih", &[3 * HIDDEN])?,
            bh: array("dec_b_hh", &[3 * HIDDEN])?,
        };
        let fc_bias = array("fc_b", &[PHONES.len()])?;
        Ok(Self {
            dict,
            enc_emb,
            encoder,
            dec_emb,
            decoder,
            fc,
            fc_bias,
        })
    }

    /// dictionary မှာ မရှိတဲ့ word -> ARPAbet
    fn predict(&self, word: &str) -> Vec<String> {
        let index = |c: char| match c {
            'a'..='z' => 3 + (c as usize - 'a' as usize),
            _ => 1,
        };
        let mut h = vec![0.0f32; HIDDEN];
        for i in word.chars().map(index).chain([2]) {
            h = self.encoder.step(self.enc_emb.row(i), &h);
        }
        let mut token = 2;
        let mut out = Vec::new();
        for _ in 0..20 {
            h = self.decoder.step(self.dec_emb.row(token), &h);
            let scores = self.fc.affine(&h, &self.fc_bias);
            token = 0;
            for (i, &v) in scores.iter().enumerate() {
                if v > scores[token] {
                    token = i;
                }
            }
            if token == END {
                break;
            }
            out.push(PHONES[token].to_string());
        }
        out
    }

    /// piper-plus English phonemizer token စာရင်း (character တစ်လုံးစီ)
    pub fn phonemize(&self, text: &str) -> Vec<char> {
        let filtered: Vec<char> = text
            .to_lowercase()
            .chars()
            .filter(|c| matches!(c, 'a'..='z' | ' ' | '\'' | '.' | ',' | '?' | '!' | '-'))
            .collect();
        let is_word_char = |c: char| matches!(c, 'a'..='z' | '\'' | '-');

        let mut words: Vec<Vec<String>> = Vec::new();
        let mut sources: Vec<String> = Vec::new();
        let mut i = 0;
        while i < filtered.len() {
            let c = filtered[i];
            if is_word_char(c) {
                let len = filtered[i..]
                    .iter()
                    .take_while(|&&c| is_word_char(c))
                    .count();
                let word: String = filtered[i..i + len].iter().collect();
                i += len;
                if !word.chars().any(|c| c.is_ascii_lowercase()) {
                    words.push(vec![word]);
                    continue;
                }
                let trimmed = word.trim_matches(['\'', '-']).to_string();
                let phones = match self.dict.get(trimmed.as_str()) {
                    Some(p) => p.split_ascii_whitespace().map(str::to_string).collect(),
                    None => self.predict(&trimmed),
                };
                sources.push(trimmed);
                words.push(phones);
            } else {
                if matches!(c, '.' | ',' | '?' | '!') {
                    words.push(vec![c.to_string()]);
                }
                i += 1;
            }
        }

        let is_punct = |t: &String| matches!(t.as_str(), "," | "." | ";" | ":" | "!" | "?");
        let mut out = Vec::new();
        let (mut source, mut need_space) = (0, false);
        for tokens in &words {
            let punct = tokens.iter().all(is_punct);
            let mut function_word = false;
            if !punct {
                function_word = sources
                    .get(source)
                    .is_some_and(|w| FUNCTION_WORDS.split_ascii_whitespace().any(|f| f == w));
                source += 1;
                if need_space {
                    out.push(' ');
                }
            }
            for (ipa, mut stress) in convert(tokens) {
                if function_word && stress >= 1 {
                    stress = 0;
                }
                match stress {
                    1 => out.push('ˈ'),
                    2 => out.push('ˌ'),
                    _ => {}
                }
                out.extend(ipa.chars());
            }
            need_space = true;
        }
        out
    }
}

/// ARPAbet -> (IPA, stress); stress -1 = မရှိ
fn convert(tokens: &[String]) -> Vec<(String, i32)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let token = tokens[i].as_str();
        let (base, stress) = match token.bytes().last() {
            Some(d @ b'0'..=b'9') => (&token[..token.len() - 1], i32::from(d - b'0')),
            _ => (token, -1),
        };
        if base.is_empty() || !base.bytes().all(|b| b.is_ascii_uppercase()) {
            out.push((token.to_string(), -1));
        } else if base == "AA" && tokens.get(i + 1).is_some_and(|t| t == "R") {
            out.push(("ɑːɹ".to_string(), stress));
            i += 1;
        } else if base == "ER" && stress == 1 {
            out.push(("ɜː".to_string(), stress));
        } else if base == "AH" && stress == 0 {
            out.push(("ə".to_string(), stress));
        } else {
            out.push((arpa_to_ipa(base).to_string(), stress));
        }
        i += 1;
    }
    out
}
