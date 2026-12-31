# قارئ الأرقام ٠١٢٣ / Reader for Eastern Arabic digits

The trained file `worker/numerals.onnx` is in the repository. You need this folder only to train it again.

1. Install the fonts: `npm i --prefix /tmp/fonts @fontsource/cairo @fontsource/amiri …` (any Arabic `@fontsource` packages).
2. Make a Python environment with `torch onnx fonttools brotli pillow opencv-python-headless onnxruntime numpy`.
3. Draw pictures, for example 9 files of 9,000, and one for testing:
   `python make_data.py /tmp/fonts/node_modules/@fontsource ../../worker/models/ara.words train1.npz 9000 1`
4. Train: `python train.py ../../worker/numerals.onnx 8 test.npz train*.npz` (about 25 minutes on 4 cores).

To measure fairly, keep some fonts out with `--without cairo,amiri` and test on them with `--only cairo,amiri`.
