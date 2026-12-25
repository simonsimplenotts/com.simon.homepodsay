#!/bin/bash
# Build speech/ : the arm64 Linux speech program, the libraries it needs and the voice. Runs on an Apple silicon Mac. Every download is pinned and checked.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd); C=$H/.cache; O=$H/../speech; mkdir -p "$C"; cd "$H"
get() { # name sha256 url
  if [ ! -f "$C/$1" ]; then curl -fsSL -o "$C/$1.part" "$3"; echo "$2  $C/$1.part" | shasum -a 256 -c - >/dev/null || { echo "checksum mismatch: $1"; shasum -a 256 "$C/$1.part"; exit 1; }; mv "$C/$1.part" "$C/$1"; fi
}
D=https://deb.debian.org/debian/pool/main
while read -r n s u; do get "$n" "$s" "$u" & pids="${pids:-} $!"; done <<L
zig.tar.xz 75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d https://ziglang.org/download/0.17.1/zig-aarch64-macos-0.17.1.tar.xz
ort.tgz 5317505e2da99be65f8e2775ba3c2afd6d2961fd78aba1bd8f56159f48820c78 https://github.com/microsoft/onnxruntime/releases/download/v1.31.1/onnxruntime-linux-aarch64-1.31.1.tgz
cori.tar.bz2 169ca8aff3adb271f009a4924c99928a811dbf2b52eaca2dbb460e8c34478c93 https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_GB-cori-medium-int8.tar.bz2
espeak-ng-data.deb d0312b604c496d2418a15145cbe225dc34fcc8cc075bb737ed0fc65e0f88ea35 $D/e/espeak-ng/espeak-ng-data_1.51+dfsg-10+deb12u2_arm64.deb
libespeak-ng1.deb 5f3d28e7b025c79bda18f5de2394a2722d611b1e3c45f0b52de51337789150a6 $D/e/espeak-ng/libespeak-ng1_1.51+dfsg-10+deb12u2_arm64.deb
libgcc-s1.deb 576926b283613db80168ddf76380a3bd877602778cf0d226caa7bfbfa71eacf3 $D/g/gcc-12/libgcc-s1_12.2.0-14+deb12u1_arm64.deb
gcc-12-base.deb 674cf6cba6d432bd200c45fe866c1652c7a53523cc2e7a613e05bc4abf7b5440 $D/g/gcc-12/gcc-12-base_12.2.0-14+deb12u1_arm64.deb
libstdc++6.deb 26e138c677a985775331373828a6c286c551ff397cb735d00e2383cb273d1cb2 $D/g/gcc-12/libstdc++6_12.2.0-14+deb12u1_arm64.deb
libc6.deb 01f4330719fd4f65580e16ea5a0527f372fca750e8f588d26deaf09f2d3b1cf4 $D/g/glibc/libc6_2.36-9+deb12u14_arm64.deb
libsonic0.deb 15987e29ab068f204178067df837a5b62025bc8927f308f6ae1bf27242473353 $D/s/sonic/libsonic0_0.2.0-12_arm64.deb
L
for p in $pids; do wait "$p"; done
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; X=$W/root; mkdir -p "$X" "$W/ort" "$W/cori" "$W/zig"
for d in "$C"/*.deb; do t=$(mktemp -d "$W/deb.XXXX"); (cd "$t" && ar x "$d" && tar xf data.tar.* -C "$X"); done
tar xzf "$C/ort.tgz" -C "$W/ort" --strip-components 1; tar xjf "$C/cori.tar.bz2" -C "$W/cori" --strip-components 1; tar xJf "$C/zig.tar.xz" -C "$W/zig" --strip-components 1
[ -d node_modules ] || npm install --no-audit --no-fund --silent
rm -rf "$O"; mkdir -p "$O/lib" "$O/espeak-ng-data/lang/gmw" "$O/licences"
Z=$W/zig/zig; T="-target aarch64-linux-gnu.2.34"; L=$X/usr/lib/aarch64-linux-gnu; LL=$X/lib/aarch64-linux-gnu
# libespeak-ng links to an audio output library that is never used here, as we only write files. An empty stand-in avoids shipping ALSA and PulseAudio.
for f in $(LC_ALL=C grep -aoE '(create_audio|audio_object)_[a-z_]+' "$L/libespeak-ng.so.1" | sort -u); do echo "void *$f(void){return 0;}"; done > "$W/pc.c"
"$Z" cc $T -shared -Wl,-soname,libpcaudio.so.0 -o "$O/lib/libpcaudio.so.0" "$W/pc.c"
cp -L "$L/libespeak-ng.so.1" "$L/libsonic.so.0" "$L/libstdc++.so.6" "$W/ort/lib/libonnxruntime.so.1" "$O/lib/"
for f in libc.so.6 libm.so.6 libdl.so.2 libpthread.so.0 librt.so.1 libgcc_s.so.1; do cp -L "$LL/$f" "$O/lib/"; done
cp -L "$LL/ld-linux-aarch64.so.1" "$O/ld.so"
"$Z" c++ $T -O2 -s -std=c++17 -I"$W/ort/include" say.cc "$O"/lib/{libonnxruntime.so.1,libespeak-ng.so.1,libpcaudio.so.0,libsonic.so.0} -o "$O/say"
chmod 755 "$O/ld.so" "$O/say"
E=$L/espeak-ng-data; cp "$E"/{phondata,phonindex,phontab,intonations,en_dict} "$O/espeak-ng-data/"; cp "$E"/lang/gmw/en* "$O/espeak-ng-data/lang/gmw/"
node bake.cjs "$W/cori" "$O/cori"
for p in libespeak-ng1 libc6 libsonic0 gcc-12-base; do cp -L "$X/usr/share/doc/$p/copyright" "$O/licences/$p.txt"; done
cp "$W/ort/LICENSE" "$O/licences/onnxruntime.txt"; cp "$W/ort/ThirdPartyNotices.txt" "$O/licences/onnxruntime-third-party.txt"
cp licences/*.txt "$O/licences/"
du -sh "$O"
