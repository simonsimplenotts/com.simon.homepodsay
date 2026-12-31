# Third-party parts

| Part | Version | Licence | Source |
|---|---|---|---|
| apple-protocols (Bas Milius) | 1.0.0-beta.2 | MIT | https://github.com/basmilius/apple-protocols |
| ONNX Runtime (Microsoft) | 1.31.1 | MIT | https://github.com/microsoft/onnxruntime |
| eSpeak NG | 1.51 (Debian 1.51+dfsg-10+deb12u2) | GPL-3.0-or-later | https://sources.debian.org/src/espeak-ng/1.51+dfsg-10+deb12u2/ |
| Sonic | 0.2.0 (Debian 0.2.0-12) | Apache-2.0 | https://sources.debian.org/src/sonic/0.2.0-12/ |
| GNU C Library | 2.36 (Debian 2.36-9+deb12u14) | LGPL-2.1-or-later | https://sources.debian.org/src/glibc/2.36-9+deb12u14/ |
| libstdc++, libgcc | 12.2.0 (Debian 12.2.0-14+deb12u1) | GPL-3.0 with the GCC Runtime Library Exception | https://sources.debian.org/src/gcc-12/12.2.0-14+deb12u1/ |
| Cori, British English Piper voice (Bryce Beattie) | medium, int8 | Public domain | https://brycebeattie.com/files/tts/ |
| Cockerel, "Rooster Song" (Joseph Sardin, BigSoundBank) | no. 0283, made mono and quieter | CC0 1.0 | https://bigsoundbank.com/song-of-rooster-s0283.html |
| Dog, "Barking Dog #2" (Joseph Sardin, BigSoundBank) | no. 2954, first two barks only, level adjusted | CC0 1.0 | https://bigsoundbank.com/barking-dog-2-s2954.html |

The voice file is the int8 version published by the k2-fsa/sherpa-onnx project, with its graph optimised by `native/bake.cjs`. The full licence texts are in `speech/licences` in the built app.
