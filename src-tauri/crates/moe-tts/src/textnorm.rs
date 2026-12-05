//! tts.norm, speak.clean, speak.sentences

use unicode_normalization::UnicodeNormalization;

/// Python str.isspace()
pub fn is_space(c: char) -> bool {
    c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c)
}

/// Python str.strip()
pub fn strip(s: &str) -> &str {
    s.trim_matches(is_space)
}

pub fn norm(text: &str) -> String {
    let composed: String = text
        .nfc()
        .filter(|c| {
            !matches!(
                c,
                '\u{200b}' | '\u{200c}' | '\u{200d}' | '\u{2060}' | '\u{feff}'
            )
        })
        .collect();
    let fixed = composed.replace("\u{1025}\u{103a}", "\u{1009}\u{103a}");
    fixed
        .split(is_space)
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// ၊ ။ -> space
pub fn gtext(text: &str) -> String {
    norm(&text.replace(['\u{104a}', '\u{104b}'], " "))
}

/// G2P မဖတ်နိုင်တဲ့ သင်္ကေတတွေ ပြောင်း/ဖယ်
pub fn clean(text: &str) -> String {
    let replaced = text
        .replace('%', " ရာခိုင်နှုန်း ")
        .replace('&', " and ")
        .replace('\u{2018}', "'")
        .replace(['\u{201c}', '\u{201d}'], " ");
    let mut out = String::with_capacity(replaced.len());
    for c in replaced.chars() {
        let allowed = matches!(c,
            '\u{1000}'..='\u{109f}' | 'A'..='Z' | 'a'..='z' | '0'..='9'
            | ' ' | ',' | '.' | '?' | '!' | ';' | ':' | '\'' | '\u{2019}' | '-' | '\n');
        let c = if allowed { c } else { ' ' };
        if !(c == ' ' && out.ends_with(' ')) {
            out.push(c);
        }
    }
    out
}

/// re.split(r"(?<=[။!?])\s*|(?<=[.])\s+|\n+") + filter
pub fn sentences(text: &str) -> Vec<String> {
    let owned = if text.contains('\n') {
        text.to_string()
    } else {
        norm(text)
    };
    let chars: Vec<char> = owned.chars().collect();
    let n = chars.len();
    let run = |from: usize, pred: &dyn Fn(char) -> bool| {
        from + chars[from..].iter().take_while(|&&c| pred(c)).count()
    };
    let match_at = |p: usize| -> Option<usize> {
        let before = p.checked_sub(1).map(|i| chars[i]);
        if matches!(before, Some('\u{104b}' | '!' | '?')) {
            return Some(run(p, &is_space));
        }
        if before == Some('.') && p < n && is_space(chars[p]) {
            return Some(run(p, &is_space));
        }
        (p < n && chars[p] == '\n').then(|| run(p, &|c| c == '\n'))
    };

    let mut pieces = Vec::new();
    let (mut last, mut p) = (0, 0);
    while p <= n {
        match match_at(p) {
            Some(end) => {
                pieces.push(chars[last..p].iter().collect::<String>());
                last = end;
                p = if end == p { p + 1 } else { end };
            }
            None => p += 1,
        }
    }
    pieces.push(chars[last..].iter().collect());
    pieces
        .iter()
        .filter(|s| {
            !s.trim_matches(|c| matches!(c, ' ' | '\u{104b}' | '.' | '!' | '?'))
                .is_empty()
        })
        .map(|s| strip(s).to_string())
        .collect()
}
