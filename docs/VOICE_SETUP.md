# Nova (Nicetry) — local Burmese STT / TTS (feature/voice)

Nova ထဲမှာ local STT (`moe_stt_r1`, int8) နဲ့ Burmese TTS (`B_e20`) ပါတယ်။
Python မလို၊ app ထဲက Rust (`ort`) နဲ့ run တယ်။ Settings → Voice test မှာ STT/TTS စမ်းနိုင်ပြီး
Phone ခလုတ်က အသံကို silence ခွဲခြားမှုနဲ့ စာသားပြောင်း၊ Gemini ထံပို့ပြီး TTS နဲ့ ပြန်ဖတ်ပေးတယ်။

## လိုအပ်တာ

- Node 20+ နဲ့ pnpm
- Rust 1.91+ (`rustup update stable`) နဲ့ Visual Studio Build Tools (C++)
- WebView2 (Windows 11 မှာ ပါပြီးသား)
- Model ဖိုင်များ (git ထဲ မပါ — အောက်က script နဲ့ ကူး)

## စမ်းနည်း (VS Code terminal, PowerShell)

Zip ကို `D:\Nicetry` ထဲ ဖြေပြီး VS Code နဲ့ ဖွင့်ထားတာကို ယူဆထားတယ်။

```powershell
cd D:\Nicetry
pnpm install
powershell -ExecutionPolicy Bypass -File scripts\copy-voice-models.ps1
pnpm tauri dev
```

- `copy-voice-models.ps1` က `D:\Moe Technologies Models\STT` (STT) နဲ့ `D:\dev\moe-tts\data` (TTS, `B_e20.onnx` ပါရမယ်) ကနေ
  `src-tauri/resources/models/` ထဲ ကူးတယ်။ ဖိုလ်ဒါ တခြားနေရာဆိုရင် `-SttModels` နဲ့ `-TtsData` နဲ့ ပေးပါ။
- ပထမအကြိမ် Rust compile မိနစ်အနည်းငယ် ကြာမယ်။
- App ပွင့်ရင် Settings → **Voice test** → `ဖတ်ပါ` / `အသံသွင်း` / `အသံရပ်`။

## ဘာတွေ ပြင်/ထည့်ထားလဲ

- `src-tauri/crates/moe-stt`, `moe-tts` — Rust crate နှစ်ခု
- `src-tauri/src/voice_stt.rs`, `voice_tts.rs` — Tauri command `stt_transcribe`, `tts_synthesize`
- `src/lib/features/voice/` — `sttService.ts`, `ttsService.ts`, `VoiceTest.svelte`
- `src-tauri/Cargo.toml` (rust-version 1.91, crate ၂ ခု), `lib.rs` (mod/init/command), `tauri.conf.json` (resources + CSP `ipc: http://ipc.localhost`)
- `SettingsContent.svelte` — Voice test menu
- `svelte.config.js` — Tauri v2 CLI က `TAURI_ENV_PLATFORM` ကို သတ်မှတ်တာမို့ အဲဒါကိုပါ စစ်ရန် (မဟုတ်ရင် `tauri build` ထုတ်တဲ့ app မှာ `index.html` မပါ)

## စမ်းပြီး / မစမ်းရသေး

- စမ်းပြီး (Linux sandbox, model **အတု**): cargo check/clippy၊ svelte-check၊ test 180 ခု၊ vite build၊ Tauri app ပွင့်ပြီး Voice test panel ပေါ်၊ `tts_synthesize` / `stt_transcribe` command ခေါ်လို့ရ
- Windows မှာ `moe-tts` crate test ၈ ခု + CLI (RTF 0.028) — user စက်မှာ အောင်ပြီး
- **မစမ်းရသေး**: model အစစ်နဲ့ app ထဲက အသံ၊ mic အသွင်း၊ Windows WebView2

## သိထားရန်

- `pnpm tauri build` အတွက် `src-tauri/tauri.conf.json` ရဲ့ `identifier` ကို `com.moetechnologies.nova` အဖြစ် သတ်မှတ်ထားသည် (`com.tauri.dev` ကို Tauri က ခွင့်မပြု)
- `geminiService.ts` က `gemini-3.8-flash` ကို အရင်သုံးတယ်။ Quota ပြည့်ခြင်း သို့မဟုတ် model မရနိုင်ခြင်းဖြစ်ရင် `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`, `gemini-2.5-flash`, `gemini-3.1-pro-preview`, `gemini-2.5-pro` အစဉ်လိုက် fallback လုပ်တယ်။ အောင်မြင်သွားတဲ့ model ကို app ဖွင့်ထားစဉ် နောက် request တွေအတွက် ဦးစားပေးမှတ်ထားတယ်။ SDK request ကို အရင်စမ်းပြီး WebView fetch မရမှ Tauri Rust HTTP fallback သုံးတယ်။

## Phone Live STT စမ်းနည်း

1. Settings → Phone → STT မှာ `Live` ကိုရွေးပါ (setting အသစ်အတွက် default ဖြစ်သည်)။
2. `Live မိုက်ခရိုဖုန်း စမ်းရန်` ကိုနှိပ်ပြီး ခွင့်ပြုချက်တောင်းလျှင် microphone ကိုခွင့်ပြုပါ။ ၄ စက္ကန့်အတွင်း စကားပြောပြီး စာသားနဲ့ ချိတ်ဆက်/interim/final ကြာချိန်ကိုကြည့်ပါ။
3. Psiphon သုံးမယ်ဆို Psiphon ဖွင့်ထားစဉ် အရင်စမ်းပါ။ ထို့နောက် Phone call မှာ Burmese/English ရောပြောပြီး transcript နဲ့ Nova အဖြေကို စစ်ပါ။
4. `Live` မချိတ်နိုင်လျှင် call က လက်ရှိ Gemini cloud direct-audio လမ်းကြောင်းသို့ အလိုအလျောက်ပြောင်းပြီး၊ အဲဒီ cloud request ကျလျှင် local STT ကိုသုံးသည်။ `Cloud` သို့ `Local` ကို Settings မှာ ကိုယ်တိုင်ရွေးနိုင်သည်။

Live စမ်းသပ်ခလုတ်နဲ့ Phone call နှစ်ခုစလုံးမှာ အသံကို Google Gemini သို့ ပို့သည်။ Live service က call ပိတ်/ရပ်ချိန်တွင် connection ကိုပိတ်ပြီး၊ network မရပါက fallback banner ပြသည်။ Local STT က transcript ကိုစက်ပေါ်မှာထုတ်ပေးသော်လည်း Nova ရဲ့အဖြေထုတ်ရန် Gemini connection လိုနေသေးသည်။
