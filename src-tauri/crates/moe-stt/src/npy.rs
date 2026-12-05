//! mel_fb.npy ဖတ်ဖို့ လိုသလောက်ပဲရှိတဲ့ .npy reader (2-D, little-endian float32)

use crate::Result;

pub fn read_f32_2d(bytes: &[u8]) -> Result<(usize, usize, Vec<f32>)> {
    if bytes.len() < 10 || &bytes[..6] != b"\x93NUMPY" {
        return Err("npy ဖိုင် မဟုတ်ပါ".into());
    }
    let (header_len, start) = match bytes[6] {
        1 => (u16::from_le_bytes([bytes[8], bytes[9]]) as usize, 10),
        2 | 3 if bytes.len() >= 12 => (
            u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize,
            12,
        ),
        v => return Err(format!("npy version {v} မထောက်ပံ့ပါ")),
    };
    let end = start + header_len;
    let header = bytes
        .get(start..end)
        .and_then(|h| std::str::from_utf8(h).ok())
        .ok_or("npy header ပျက်နေပါတယ်")?;
    if !header.contains("'<f4'") || !header.contains("'fortran_order': False") {
        return Err(format!("float32 C-order npy လိုပါတယ်: {header}"));
    }
    let shape = header
        .split_once("'shape': (")
        .and_then(|(_, rest)| rest.split_once(')'))
        .map(|(s, _)| s)
        .ok_or("npy shape မတွေ့ပါ")?;
    let dims: Vec<usize> = shape
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.parse().map_err(|_| "npy shape ဖတ်မရပါ".to_string()))
        .collect::<Result<_>>()?;
    let [rows, cols] = dims[..] else {
        return Err("2-D array လိုပါတယ်".into());
    };
    let body = &bytes[end..];
    if body.len() != rows * cols * 4 {
        return Err("npy data အရွယ်အစား မကိုက်ပါ".into());
    }
    let data = body
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    Ok((rows, cols, data))
}
