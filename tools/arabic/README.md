# قارئ الكلمات العربية / Reader for Arabic words

The trained file `worker/arabic.onnx` is in the repository. You need this folder only to train it again.

It is PaddleOCR's `arabic_PP-OCRv5_mobile_rec` (Apache-2.0), trained further on drawn pictures of words in 28 open typefaces. No real document was used.

1. Install the fonts and the Python environment as in `tools/digits/README.md`. Add `pyyaml` and a Pillow with Raqm.
2. Draw pictures, for example 7 files of 9,500, and one for testing:
   `python make_data.py /tmp/fonts/node_modules/@fontsource ../../worker/models/ara.words train1.npz 9500 1`
3. Train for 50 minutes on 4 cores:
   `python train.py ../../worker/arabic.onnx ../../worker/models/rec.yml new.onnx 50 test.npz train*.npz`

Look at some of the pictures before training. A mark that a font lacks silently removes every word that carries it.

To measure fairly, keep some fonts out with `--without amiri,cairo` and test on them with `--only amiri,cairo`.
