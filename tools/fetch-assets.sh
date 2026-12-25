#!/usr/bin/env bash
# Fetch what is needed to rebuild the food data and to train the camera. The app itself
# needs none of it: its one model is in the repository (app/public/models/camera).
set -euo pipefail
cd "$(dirname "$0")/.."

HF=https://huggingface.co
get () { # get <dest> <url>
  local dest="$1" url="$2"
  if [ -s "$dest" ]; then echo "skip $dest"; return 0; fi
  mkdir -p "$(dirname "$dest")"
  echo "GET $url"
  curl -fsSL --retry 3 -o "$dest.part" "$url" && mv "$dest.part" "$dest"
}

# --- Food-101 classifier: the database build reads its list of labels ---
SWIN=$HF/onnx-community/swin-finetuned-food101-ONNX/resolve/main
get tools/data/swin-food101/onnx/model_int8.onnx   "$SWIN/onnx/model_int8.onnx"
get tools/data/swin-food101/config.json            "$SWIN/config.json"

# --- MobileCLIP-S2: its text half turns food names into the vectors the camera compares
# a photo with (tools/build-embeddings.mjs); its picture half taught the camera ---
MC=$HF/Xenova/mobileclip_s2/resolve/main
get tools/data/mobileclip-s2/onnx/vision_model.onnx "$MC/onnx/vision_model.onnx"
get tools/data/mobileclip-s2/onnx/text_model.onnx  "$MC/onnx/text_model.onnx" # the 16-bit export trips a bug in ONNX Runtime
get tools/data/mobileclip-s2/tokenizer.json        "$MC/tokenizer.json"
get tools/data/mobileclip-s2/tokenizer_config.json "$MC/tokenizer_config.json"
get tools/data/mobileclip-s2/config.json           "$MC/config.json"

# Models of earlier versions; the build would publish them.
rm -rf app/public/models/swin-food101 app/public/models/mobileclip-s2 app/public/models/slimsam

# --- USDA FNDDS 2021-2023 (nutrition source data, build-time) ---
get tools/data/fndds.zip "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_csv_2024-10-31.zip"
# Unpacked, because the database build and the provenance test read the CSVs.
get tools/data/sr.zip "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip"
[ -d tools/data/sr ] || unzip -q tools/data/sr.zip -d tools/data/sr
[ -d tools/data/fndds ] || unzip -q tools/data/fndds.zip -d tools/data/fndds

echo "ALL ASSETS FETCHED"
