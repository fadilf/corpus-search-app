# Contributing

Bug reports and pull requests are welcome. For a larger change, open an issue first.

```bash
npm ci
npm run typecheck
npm test                  # uses the sample corpus; no key or network needed
npm run build
```

- **New kinds of source.** Most don't need a change here: any script can write a [bundle](docs/bundle-format.md). An importer belongs in `scripts/adapters/` if others have files in the same format. Add a test on a small made-up source, as in `tests/rice-adapter.test.ts`.
- **Test data** must be invented or in the public domain. Don't use real people's names from an archive.
- **New dependencies** need a license compatible with Apache 2.0. `npm run build` stops if a package names none.
- This Next.js version differs from older ones; its documentation is in `node_modules/next/dist/docs/`.

Contributions are under the [Apache License 2.0](LICENSE), as its section 5 says.
