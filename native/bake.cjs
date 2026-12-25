// Optimise the voice's graph once, here, so the Homey doesn't have to do it for every phrase. Also writes the small text files say.cc reads.
// usage: node bake.cjs <unpacked k2-fsa voice dir> <out dir>
const ort = require('onnxruntime-node'), fs = require('fs'), path = require('path');
const [, , src, out] = process.argv;
(async () => {
  const model = fs.readdirSync(src).find(f => f.endsWith('.onnx'));
  const c = JSON.parse(fs.readFileSync(path.join(src, model + '.json'), 'utf8')), i = c.inference;
  fs.mkdirSync(out, { recursive: true });
  // "extended" is portable; "all" would tie the file to the chip it was built on.
  await (await ort.InferenceSession.create(path.join(src, model), { graphOptimizationLevel: 'extended', optimizedModelFilePath: path.join(out, 'model.onnx') })).release();
  // Plain "en" is British English in this eSpeak NG version; "en-gb" is not a file name it knows.
  fs.writeFileSync(path.join(out, 'voice.cfg'), `piper ${c.audio.sample_rate} en ${i.noise_scale} ${i.length_scale} ${i.noise_w}\n`);
  fs.writeFileSync(path.join(out, 'ids.txt'), Object.entries(c.phoneme_id_map).filter(([k]) => [...k].length === 1).map(([k, v]) => `${k.codePointAt(0)} ${v[0]}\n`).join(''));
  fs.copyFileSync(path.join(src, 'MODEL_CARD'), path.join(out, 'MODEL_CARD'));
})();
