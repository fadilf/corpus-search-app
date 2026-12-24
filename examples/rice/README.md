# Example: a newspaper and a yearbook

This app was first built for the student publications of Rice University: the newspaper *The Thresher* and the yearbook *The Campanile*. Their importer is included as an example of a corpus with its own format. The corpus itself is not: neither the page text nor the scans are in this repository.

It shows what to do when `import folder` doesn't fit your files. Here the source is OCR output, one JSON file per page:

```
data/<collection>/pages/<item>/page-001.json   regions with a class, a box and text
metadata/source_links.jsonl                    title, date, page count and web address of each item
source_rights.jsonl                            rights statements
```

[scripts/adapters/rice.ts](../../scripts/adapters/rice.ts) turns that into a [bundle](../../docs/bundle-format.md) in about 100 lines:

- `regionType` maps the OCR model's classes (`Section-header`, `Table`, …) to the types search filters know (`headline`, `listing`, …).
- `parseSourceDate` turns "November 13 1969" into `1969-11-13`.
- `imageKey` works out each page's file name, so scans can stay where they are.
- `cleanRegionText` (in `src/lib/ocrText.ts`) removes HTML and LaTeX leftovers from OCR text. You can use it in any importer.
- `readRice` yields one item with its pages at a time, so a large corpus never has to fit in memory.

[corpus.yaml](corpus.yaml) names the two collections, cites sources by date (`cite: date`), and tells the agent about OCR errors. [tests/rice-adapter.test.ts](../../tests/rice-adapter.test.ts) runs the importer on a made-up source.

## Writing your own

You don't have to add to this repository: a script in any language that writes a bundle is enough, and `corpus check` tells you what is wrong with it. To add a command like `import rice`, copy `rice.ts`, change what it reads, and add it next to the others in `scripts/corpus.ts`.
