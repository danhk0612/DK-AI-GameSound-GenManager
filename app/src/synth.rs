//! Deterministic mono, 24 kHz. Recipes contain data only.
use serde_json::Value;
use std::f64::consts::TAU;

pub fn wav(pcm: &[u8]) -> Vec<u8> {
    let n = pcm.len() as u32;
    let mut w = b"RIFF".to_vec();
    w.extend((36 + n).to_le_bytes());
    w.extend(b"WAVEfmt ");
    w.extend(16u32.to_le_bytes());
    w.extend(1u16.to_le_bytes());
    w.extend(1u16.to_le_bytes());
    w.extend(24000u32.to_le_bytes());
    w.extend(48000u32.to_le_bytes());
    w.extend(2u16.to_le_bytes());
    w.extend(16u16.to_le_bytes());
    w.extend(b"data");
    w.extend(n.to_le_bytes());
    w.extend(pcm);
    w
}
pub fn render(item: &Value) -> Vec<u8> {
    let mode = item["preset"].as_str().unwrap();
    let n = item["duration_ms"].as_u64().unwrap() as usize * 24;
    let mut seed = item["seed"].as_u64().unwrap_or(1) as u32;
    let freq = item["hz"].as_f64().unwrap_or(660.);
    let notes = item["notes"]
        .as_array()
        .map(|a| a.iter().map(|v| v.as_f64().unwrap()).collect::<Vec<_>>())
        .unwrap_or_else(|| vec![60., 67., 72., 74., 63., 67., 70., 67.]);
    let beats = (item["bpm"].as_f64().unwrap_or(100.) * n as f64 / 1_440_000.)
        .round()
        .max(1.);
    let level = item["intensity"].as_f64().unwrap_or(75.) / 75.;
    let decay = item["decay"].as_f64().unwrap_or(100.) / 100.;
    let texture = item["texture"].as_f64().unwrap_or(50.) / 50.;
    let timbre = item["timbre"].as_str().unwrap_or("pluck");
    let cross = if mode == "wind" && item["seamless"] == true {
        (n / 5).min(2400)
    } else {
        0
    };
    let mut head = Vec::with_capacity(cross);
    let mut low = 0.;
    let mut air = 0.;
    let mut pcm = Vec::with_capacity(n * 2);
    for i in 0..n + cross {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let noise = seed as f64 / 2147483648. - 1.;
        let u = (i % n) as f64 / n as f64;
        let t = i as f64 / 24000.;
        low += 0.035 * (noise - low);
        air += (0.05 + 0.16 * texture) * (noise - air);
        let a = TAU * t * freq;
        let x = match mode {
            "impact" => {
                (0.8 * (TAU * (t * freq * 0.12 + 2.8 * (1. - (-50. * t).exp()))).sin() + 0.65 * air)
                    * (-8. * u * decay).exp()
                    + noise * (-45. * u).exp() * 0.45
            }
            "magic" => {
                (a.sin() * 0.5 + (a * 1.5).sin() * 0.31 + (a * 2.006).sin() * 0.22)
                    * (0.75 + 0.25 * (t * 44.).cos())
                    * (-3.2 * u * decay).exp()
            }
            "wind" => {
                (low * 2.6 + air * 0.19 * texture)
                    * (0.68 + 0.22 * (TAU * u).sin() + 0.1 * (TAU * u * 3.).sin())
            }
            "loop" => {
                let pos = u * beats;
                let note = notes[pos as usize % notes.len()];
                let p = TAU * 440. * 2f64.powf((note - 69.) / 12.) * pos.fract() * n as f64
                    / (beats * 24000.);
                let env = (pos.fract() * 55.).min(1.)
                    * ((1. - pos.fract()) * 12.).min(1.)
                    * (-2.5 * pos.fract()).exp();
                let tone = match timbre {
                    "bell" => 0.58 * p.sin() + 0.3 * (p * 2.01).sin() + 0.12 * (p * 3.9).sin(),
                    "bass" => 0.75 * (p / 2.).sin() + 0.25 * p.sin(),
                    "reed" => 0.65 * p.sin() + 0.22 * (3. * p).sin() + 0.13 * (5. * p).sin(),
                    _ => 0.54 * p.sin() + 0.19 * (p * 2.).sin() + 0.27 * (p / 2.).sin(),
                };
                tone * env
            }
            _ => {
                ((a * (1. + u * 0.38)).sin() * 0.7 + (2. * a).sin() * 0.2) * (-6. * u * decay).exp()
            }
        };
        let edge = if mode == "wind" { 1200. } else { 48. };
        // Crossfade the end into the warm-up segment so wind loops without a silent gap.
        let sample = if cross == 0 {
            x * (i.min(n - 1 - i) as f64 / edge).min(1.)
        } else if i < cross {
            head.push(x);
            continue;
        } else if i >= n {
            let phase = (i - n) as f64 / (cross - 1) as f64 * TAU / 4.;
            x * phase.cos() + head[i - n] * phase.sin()
        } else {
            x
        };
        pcm.extend((((sample * level).tanh() * 30000.) as i16).to_le_bytes());
    }
    wav(&pcm)
}
