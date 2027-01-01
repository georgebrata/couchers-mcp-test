#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROTO_DIR="$ROOT/proto/api"
OUT_DIR="$ROOT/src/gen"
PLUGIN="$ROOT/node_modules/.bin/protoc-gen-ts_proto"

if [[ ! -x "$PLUGIN" && ! -f "$PLUGIN" ]]; then
  echo "protoc-gen-ts_proto not found. Run npm install first." >&2
  exit 1
fi

PROTOC=""
if command -v protoc >/dev/null 2>&1; then
  PROTOC="$(command -v protoc)"
elif [[ -x "$ROOT/node_modules/grpc-tools/bin/protoc" ]]; then
  PROTOC="$ROOT/node_modules/grpc-tools/bin/protoc"
elif [[ -f "$ROOT/node_modules/grpc-tools/bin/protoc.js" ]]; then
  PROTOC="node $ROOT/node_modules/grpc-tools/bin/protoc.js"
else
  echo "protoc not found. Install protobuf-compiler or grpc-tools." >&2
  exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

# Well-known types are resolved from the grpc-tools bundled include dir when present.
INCLUDE_ARGS=(-I "$PROTO_DIR")
if [[ -d "$ROOT/node_modules/google-proto-files" ]]; then
  INCLUDE_ARGS+=(-I "$ROOT/node_modules/google-proto-files")
fi
PROTOC_WELL_KNOWN="$ROOT/node_modules/grpc-tools/bin"
if [[ -d "$ROOT/node_modules/protobufjs/google" ]]; then
  INCLUDE_ARGS+=(-I "$ROOT/node_modules/protobufjs")
fi

PROTOS=()
while IFS= read -r proto; do
  PROTOS+=("$proto")
done < <(find "$PROTO_DIR" -name '*.proto' | sort)

# shellcheck disable=SC2086
$PROTOC \
  "${INCLUDE_ARGS[@]}" \
  --plugin=protoc-gen-ts_proto="$PLUGIN" \
  --ts_proto_out="$OUT_DIR" \
  --ts_proto_opt=outputServices=grpc-js,esModuleInterop=true,useOptionals=messages,forceLong=string,outputServices=generic-definitions,useExactTypes=false,exportCommonSymbols=false,importSuffix=.js \
  "${PROTOS[@]}"

echo "generated TypeScript stubs into src/gen" >&2
