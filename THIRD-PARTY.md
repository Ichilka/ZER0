# Third-party work in ZER0

## Hermes Agent

The background review, memory and curator prompts and rules in `server/zer0/hermes.py` are ported from
[Hermes Agent](https://github.com/NousResearch/hermes-agent) by Nous Research, commit `b15b1618`.

```
MIT License

Copyright (c) 2025 Nous Research

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Installed separately, not included here

The installer downloads these from their own publishers. Each keeps its own license.

| What | Used for | License |
|---|---|---|
| [Claude Code](https://code.claude.com), through the Claude Agent SDK | Talking to Claude | Anthropic's terms |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and Whisper models | Dictation | MIT |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) voice model, files from [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) | Spoken replies | Apache 2.0 (model) |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) | Turning words into sounds | GPL-3.0. On Linux ZER0 runs it as a separate program. The Windows development setup loads it as a library through `espeakng-loader` |
| Python and npm packages in `server/requirements.txt` and `web/package.json` | The app | Mostly MIT, BSD and Apache 2.0 |
| Inter and JetBrains Mono fonts | Interface | SIL Open Font License |
