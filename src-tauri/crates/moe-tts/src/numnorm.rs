//! numnorm.py ရဲ့ port: ဂဏန်း -> စကားလုံး (မြန်မာ / English)

use regex::{Captures, Regex};

use crate::Result;

const MY_D: [&str; 10] = [
    "သုည",
    "တစ်",
    "နှစ်",
    "သုံး",
    "လေး",
    "ငါး",
    "ခြောက်",
    "ခုနှစ်",
    "ရှစ်",
    "ကိုး",
];
const EN_D: [&str; 10] = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
];
const EN_T: [&str; 10] = [
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const EN_TY: [&str; 10] = [
    "x", "x", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];
const LONG_DIGITS: usize = 9;

fn my_parts(mut n: u128) -> Vec<String> {
    if n == 0 {
        return vec![MY_D[0].to_string()];
    }
    let mut parts: Vec<String> = Vec::new();
    for (value, name) in [
        (10_000_000, "ကုဋေ"),
        (1_000_000, "သန်း"),
        (100_000, "သိန်း"),
        (10_000, "သောင်း"),
    ] {
        if n >= value {
            let mut count = my_parts(n / value);
            n %= value;
            if let Some(last) = count.last_mut() {
                last.push_str(name);
            }
            parts.append(&mut count);
        }
    }
    for (value, plain, joined) in [(1000, "ထောင်", "ထောင့်"), (100, "ရာ", "ရာ့")]
    {
        if n >= value {
            let q = (n / value) as usize;
            n %= value;
            parts.push(format!("{}{}", MY_D[q], if n > 0 { joined } else { plain }));
        }
    }
    if n >= 10 {
        let (q, rest) = ((n / 10) as usize, (n % 10) as usize);
        let prefix = if q == 1 { "" } else { MY_D[q] };
        parts.push(if rest > 0 {
            format!("{prefix}ဆယ့်{}", MY_D[rest])
        } else {
            format!("{prefix}ဆယ်")
        });
        n = 0;
    }
    if n > 0 {
        parts.push(MY_D[n as usize].to_string());
    }
    parts
}

fn en_cardinal(n: u128) -> String {
    let tail = |r: u128| {
        if r == 0 {
            String::new()
        } else {
            format!(" {}", en_cardinal(r))
        }
    };
    match n {
        0..=9 => EN_D[n as usize].to_string(),
        10..=19 => EN_T[n as usize - 10].to_string(),
        20..=99 => {
            let rest = match n % 10 {
                0 => String::new(),
                r => format!(" {}", EN_D[r as usize]),
            };
            format!("{}{rest}", EN_TY[(n / 10) as usize])
        }
        100..=999 => format!("{} hundred{}", EN_D[(n / 100) as usize], tail(n % 100)),
        _ => {
            let (value, name) = if n >= 1_000_000_000 {
                (1_000_000_000, "billion")
            } else if n >= 1_000_000 {
                (1_000_000, "million")
            } else {
                (1000, "thousand")
            };
            format!("{} {name}{}", en_cardinal(n / value), tail(n % value))
        }
    }
}

fn digits(s: &str, burmese: bool) -> String {
    let table = if burmese { &MY_D } else { &EN_D };
    s.chars()
        .filter_map(|c| c.to_digit(10))
        .map(|d| table[d as usize])
        .collect::<Vec<_>>()
        .join(" ")
}

fn cardinal(s: &str, burmese: bool) -> String {
    match s.parse::<u128>() {
        Ok(n) if burmese => my_parts(n).join(" "),
        Ok(n) => en_cardinal(n),
        Err(_) => digits(s, burmese), // u128 ထက်ကြီး
    }
}

/// ဂဏန်းရဲ့ ဘာသာ: မြန်မာဂဏန်း -> my; မဟုတ်ရင် နောက်စာလုံး၊ ပြီးမှ ရှေ့စာလုံး ကြည့်
fn is_burmese(before: &str, number: &str, after: &str) -> bool {
    const SKIP: &[char] = &[' ', '\u{104a}', '\u{104b}', ',', '.', '!', '?', ';', ':'];
    let burmese = |c: char| ('\u{1000}'..='\u{109f}').contains(&c);
    if number
        .chars()
        .any(|c| ('\u{1040}'..='\u{1049}').contains(&c))
    {
        return true;
    }
    let next = after.trim_start_matches(SKIP).chars().next();
    let previous = before.trim_end_matches(SKIP).chars().next_back();
    if next.is_some_and(burmese) {
        return true;
    }
    !(next.is_some_and(|c| c.is_ascii_alphabetic())
        || previous.is_some_and(|c| c.is_ascii_alphabetic()))
}

pub struct Numbers {
    pattern: Regex,
}

impl Numbers {
    pub fn new() -> Result<Self> {
        let pattern = Regex::new("[0-9၀-၉]+(?:[.,][0-9၀-၉]+)*").map_err(|e| e.to_string())?;
        Ok(Self { pattern })
    }

    /// `strict`: "2.5.1" လို ဒသမ နှစ်ခုပါရင် Python လိုပဲ error
    pub fn normalize(&self, text: &str, strict: bool) -> Result<String> {
        let mut failure = None;
        let result = self.pattern.replace_all(text, |c: &Captures| {
            let Some(m) = c.get(0) else {
                return String::new();
            };
            let s: String = m
                .as_str()
                .chars()
                .filter(|&c| c != ',')
                .map(|c| match c {
                    '\u{1040}'..='\u{1049}' => char::from(b'0' + (c as u32 - 0x1040) as u8),
                    other => other,
                })
                .collect();
            let burmese = is_burmese(&text[..m.start()], m.as_str(), &text[m.end()..]);
            let point = if burmese { "ဒသမ" } else { "point" };
            if let Some((whole, rest)) = s.split_once('.') {
                if strict && rest.contains('.') {
                    failure = Some(format!("ဂဏန်း ဖတ်မရပါ: {}", m.as_str()));
                }
                let mut out = cardinal(whole, burmese);
                for part in rest.split('.') {
                    out = format!("{out} {point} {}", digits(part, burmese));
                }
                out
            } else if s.len() > LONG_DIGITS || (s.len() > 1 && s.starts_with('0')) {
                digits(&s, burmese) // ဖုန်းနံပါတ် / code
            } else {
                cardinal(&s, burmese)
            }
        });
        match failure {
            Some(e) => Err(e),
            None => Ok(result.into_owned()),
        }
    }
}
