# Comparison framework

This folder scores each model implementation in a sibling directory such as `grok4.7/`.

```bash
node compare/run.mjs
node compare/run.mjs --run
```

`--run` executes each implementation's typecheck, lint, and unit-test commands when those scripts exist.

Outputs:

- `compare/out/report.json`
- `compare/out/REPORT.md`

## Metrics

- Handwritten, generated, and test lines of code
- Detected MCP tools and platform features
- Unit-test file count and optional test execution
- Line coverage from `coverage/coverage-summary.json` or `coverage/lcov.info`
- Reliability score out of 5, using `compare/rubric.json`

Add another implementation by placing it in a new top-level folder with a `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, or `src/` directory.
