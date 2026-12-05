//! tts.py ရဲ့ Fst / FstG2P / G2P port: OpenFst (vector, standard) reader + lowest-cost search

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;

use crate::{textnorm, Result};

const MAGIC: i32 = 2_125_659_606;
const SYMTAB_MAGIC: i32 = 2_125_658_996;
const MAX_STEPS: usize = 200_000;

struct Arc {
    ilabel: i32,
    olabel: i32,
    weight: f32,
    next: i32,
}

struct Fst {
    start: usize,
    finals: Vec<f32>,
    arcs: Vec<Vec<Arc>>,
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8]> {
        let end = self.pos.checked_add(n).ok_or("FST ပျက်နေပါတယ်")?;
        let slice = self.bytes.get(self.pos..end).ok_or("FST ဖိုင် တိုနေပါတယ်")?;
        self.pos = end;
        Ok(slice)
    }
    fn array<const N: usize>(&mut self) -> Result<[u8; N]> {
        let mut out = [0; N];
        out.copy_from_slice(self.take(N)?);
        Ok(out)
    }
    fn i32(&mut self) -> Result<i32> {
        Ok(i32::from_le_bytes(self.array()?))
    }
    fn i64(&mut self) -> Result<i64> {
        Ok(i64::from_le_bytes(self.array()?))
    }
    fn f32(&mut self) -> Result<f32> {
        Ok(f32::from_le_bytes(self.array()?))
    }
    fn count(&mut self) -> Result<usize> {
        let n = self.i64()?;
        // တစ်ခုချင်း အနည်းဆုံး 1 byte
        usize::try_from(n)
            .ok()
            .filter(|&n| n <= self.bytes.len())
            .ok_or_else(|| "FST count မမှန်ပါ".to_string())
    }
    fn string(&mut self) -> Result<String> {
        let n = usize::try_from(self.i32()?).map_err(|e| e.to_string())?;
        String::from_utf8(self.take(n)?.to_vec()).map_err(|e| e.to_string())
    }
}

impl Fst {
    fn parse(bytes: &[u8]) -> Result<Self> {
        let mut r = Reader { bytes, pos: 0 };
        if r.i32()? != MAGIC {
            return Err("OpenFst ဖိုင် မဟုတ်ပါ".into());
        }
        let (kind, arc_type) = (r.string()?, r.string()?);
        if kind != "vector" || arc_type != "standard" {
            return Err(format!("မထောက်ပံ့တဲ့ FST: {kind}/{arc_type}"));
        }
        r.i32()?; // version
        let flags = r.i32()?;
        r.i64()?; // properties
        let start = r.i64()?;
        let states = r.count()?;
        r.i64()?; // num arcs
        for flag in [1, 2] {
            if flags & flag != 0 {
                if r.i32()? != SYMTAB_MAGIC {
                    return Err("symbol table ပျက်နေပါတယ်".into());
                }
                r.string()?;
                r.i64()?;
                r.i64()?;
                for _ in 0..r.count()? {
                    r.string()?;
                    r.i64()?;
                }
            }
        }
        let mut finals = Vec::with_capacity(states);
        let mut arcs = Vec::with_capacity(states);
        for _ in 0..states {
            finals.push(r.f32()?);
            let n = r.count()?;
            let mut list = Vec::with_capacity(n);
            for _ in 0..n {
                let arc = Arc {
                    ilabel: r.i32()?,
                    olabel: r.i32()?,
                    weight: r.f32()?,
                    next: r.i32()?,
                };
                if arc.next < 0 || arc.next as usize >= states {
                    return Err("FST arc မမှန်ပါ".into());
                }
                list.push(arc);
            }
            arcs.push(list);
        }
        let start = usize::try_from(start)
            .ok()
            .filter(|&s| s < states)
            .ok_or("FST start state မမှန်ပါ")?;
        if r.pos != bytes.len() {
            return Err("FST နောက်ဆုံးမှာ byte ပိုနေပါတယ်".into());
        }
        Ok(Self {
            start,
            finals,
            arcs,
        })
    }

    /// အနည်းဆုံး cost ရဲ့ output labels; လက်မခံရင် None
    fn labels(&self, word: &str) -> Result<Option<Vec<i32>>> {
        type Key = (usize, usize); // (state, input position)
        let input: Vec<i32> = word.chars().map(|c| c as i32).collect();
        let n = input.len();
        let mut best: HashMap<Key, f64> = HashMap::from([((self.start, 0), 0.0)]);
        let mut previous: HashMap<Key, (Key, i32)> = HashMap::new();
        let mut buckets: Vec<VecDeque<usize>> = vec![VecDeque::new(); n + 1];
        let mut queued: Vec<HashSet<usize>> = vec![HashSet::new(); n + 1];
        buckets[0].push_back(self.start);
        queued[0].insert(self.start);
        for i in 0..=n {
            let mut steps = 0;
            while let Some(q) = buckets[i].pop_front() {
                queued[i].remove(&q);
                steps += 1;
                if steps > MAX_STEPS {
                    return Err("FST negative epsilon cycle".into());
                }
                let cost = best[&(q, i)];
                for arc in &self.arcs[q] {
                    let j = if arc.ilabel == 0 {
                        i
                    } else if i < n && arc.ilabel == input[i] {
                        i + 1
                    } else {
                        continue;
                    };
                    let next = arc.next as usize;
                    let total = cost + arc.weight as f64;
                    if total < best.get(&(next, j)).copied().unwrap_or(f64::INFINITY) {
                        best.insert((next, j), total);
                        previous.insert((next, j), ((q, i), arc.olabel));
                        if queued[j].insert(next) {
                            buckets[j].push_back(next);
                        }
                    }
                }
            }
        }
        let mut end: Option<(f64, Key)> = None;
        for (q, &weight) in self.finals.iter().enumerate() {
            if weight != f32::INFINITY {
                if let Some(&cost) = best.get(&(q, n)) {
                    let total = cost + weight as f64;
                    if total < end.map_or(f64::INFINITY, |e| e.0) {
                        end = Some((total, (q, n)));
                    }
                }
            }
        }
        let Some((_, mut key)) = end else {
            return Ok(None);
        };
        let mut out = Vec::new();
        let mut remaining = previous.len() + 1;
        while let Some(&(from, olabel)) = previous.get(&key) {
            remaining = remaining.checked_sub(1).ok_or("FST path cycle")?;
            if olabel != 0 {
                out.push(olabel);
            }
            key = from;
        }
        out.reverse();
        Ok(Some(out))
    }
}

pub struct BurmeseG2p {
    fst: Fst,
    symbols: HashMap<i32, String>,
    symbol_to_id: HashMap<String, i64>,
}

impl BurmeseG2p {
    pub fn load(dir: &Path) -> Result<Self> {
        let read = |name: &str| {
            std::fs::read(dir.join(name))
                .map_err(|e| format!("{} ဖတ်မရပါ: {e}", dir.join(name).display()))
        };
        let fst = Fst::parse(&read("G2P.fst")?)?;
        let table = String::from_utf8(read("ipa_phoneme.syms")?).map_err(|e| e.to_string())?;
        let mut symbols = HashMap::new();
        for line in table.lines().filter(|l| !l.is_empty()) {
            let (symbol, id) = line.rsplit_once('\t').ok_or("syms ဖိုင် format မမှန်ပါ")?;
            let id = id.trim().parse().map_err(|_| "syms id မမှန်ပါ")?;
            symbols.insert(id, symbol.to_string());
        }
        let map = crate::frontend::read_json(&dir.join("burmese_real_id_map_v5.json"))?;
        let symbol_to_id = map["symbol_to_id"]
            .as_object()
            .ok_or("symbol_to_id မရှိပါ")?
            .iter()
            .filter_map(|(k, v)| v.as_i64().map(|v| (k.clone(), v)))
            .collect();
        Ok(Self {
            fst,
            symbols,
            symbol_to_id,
        })
    }

    /// -> [1,0,p1,0,...,pn,0,2]; G2P မရ / symbol မသိရင် None
    pub fn ids(&self, text: &str) -> Result<Option<Vec<i64>>> {
        let line = textnorm::gtext(text);
        let mut out = vec![1, 0];
        // word တစ်ခုချင်း FST ဖြတ် (thrax_g2p အတိုင်း)
        for word in line.split(textnorm::is_space).filter(|w| !w.is_empty()) {
            let Some(labels) = self.fst.labels(word)? else {
                return Ok(None);
            };
            for label in labels {
                let symbol = self
                    .symbols
                    .get(&label)
                    .ok_or_else(|| format!("FST label {label} မသိပါ"))?;
                if symbol == "." || symbol == "|" {
                    continue;
                }
                let Some(&id) = self.symbol_to_id.get(symbol) else {
                    return Ok(None);
                };
                out.extend([id, 0]);
            }
        }
        if out.len() == 2 {
            return Ok(None);
        }
        out.push(2);
        Ok(Some(out))
    }
}
