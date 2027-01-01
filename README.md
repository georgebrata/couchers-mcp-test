# couchers-mcp model comparison

This repository holds independent implementations of the Couchers.org MCP connector, one folder per model.

- [`grok4.7/`](grok4.7/) — current Grok 4.7 implementation
- [`opus5.6/`](opus5.6/) — Opus 5.6 implementation
- Additional folders can be added later for other models

## Compare implementations

```bash
node compare/run.mjs
node compare/run.mjs --run
```

The report includes lines of code, detected functionalities, test coverage, a reliability score out of 5, and related stats. See [`compare/README.md`](compare/README.md).
