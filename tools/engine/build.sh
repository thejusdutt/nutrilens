#!/usr/bin/env bash
# ONNX Runtime for the browser with only what the camera needs: 1.7 MB instead of 13.5.
#
# The same source as the npm package in app/package.json, without the kernels, graph
# optimisers and ONNX reader the camera never calls; tools/camera/pack.py saves the model already
# optimised, in ONNX Runtime's own format. Takes about 20 minutes and 4 GB of disk.
#
#   tools/engine/build.sh <empty folder>
#
# If the model gains an operation, add it to operators.config
# (python -m onnxruntime.tools.convert_onnx_models_to_ort --enable_type_reduction lists them)
# and build again: this runtime refuses a model it has no kernel for.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); work=$(mkdir -p "$1" && cd "$1" && pwd)
version=$(node -p "require('$here/../../app/package.json').dependencies['onnxruntime-web']")
git clone --depth 1 -b "v$version" https://github.com/microsoft/onnxruntime.git "$work/ort"
emsdk=$(sed -n 's/.*"--emsdk_version", default="\([^"]*\)".*/\1/p' "$work/ort/tools/ci_build/build_args.py")
git clone --depth 1 -b "$emsdk" https://github.com/emscripten-core/emsdk.git "$work/emsdk"
"$work/emsdk/emsdk" install "$emsdk"
rm -rf "$work/ort/cmake/external/emsdk"; ln -s "$work/emsdk" "$work/ort/cmake/external/emsdk"
python3 -m venv "$work/venv"; "$work/venv/bin/pip" -q install flatbuffers numpy
cd "$work/ort"
"$work/venv/bin/python" tools/ci_build/build.py --build_dir "$work/out" --config Release \
  --build_wasm --enable_wasm_simd --enable_wasm_threads --disable_wasm_exception_catching \
  --minimal_build --disable_exceptions --disable_rtti --disable_ml_ops \
  --include_ops_by_config "$here/operators.config" --enable_reduced_operator_type_support \
  --skip_tests --skip_submodule_sync --allow_running_as_root
cp "$work/out/Release/ort-wasm-simd-threaded.wasm" "$work/out/Release/ort-wasm-simd-threaded.mjs" "$here/"
ls -l "$here"/*.wasm
