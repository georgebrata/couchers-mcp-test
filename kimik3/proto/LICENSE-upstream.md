# Upstream protobuf definitions

The `.proto` files under `proto/api/` are vendored verbatim from
[Couchers-org/couchers](https://github.com/Couchers-org/couchers) (`app/proto/api/`),
pinned to the commit recorded in `proto/UPSTREAM_PIN.json`.

The upstream repository is distributed under the MIT License:
<https://github.com/Couchers-org/couchers/blob/develop/license.md>

These files are the API definitions of Couchers.org and are used solely to
generate typed gRPC clients; they are not modified. Run
`npm run proto:sync -- --verify` to check local files against the recorded
SHA-256 hashes.
