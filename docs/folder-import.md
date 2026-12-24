# Importing a folder

```bash
npm run corpus -- import folder ~/my-documents     # writes ./bundle
npm run corpus -- build                            # writes ./data
```

Your files are only read, never changed. Page files are copied into `bundle/files`, so allow disk space for a second copy. Run both commands again after any change; the bundle is replaced each time. [`sample/`](../sample/README.md) has an example of everything below.

## What becomes an item

| In the folder | Becomes |
|---|---|
| `.pdf` | One item. Uses the PDF's own text; split into one file per page |
| `.txt` | One item. Form feeds are page breaks; otherwise divided into pages of about 4,000 characters |
| `.md` | The same, with headings and lists recognised. `title` and `date` are read from front matter |
| `.html` | The same. Menus, scripts, and headers and footers outside the main content are left out |
| `.jpg` `.png` `.webp` `.tif` | One item each; a multi-page TIFF is one item with several pages |
| A folder with nothing but page images | One item, with its pages in name order (`p2` before `p10`) |

Other file types are left out and listed at the end, as are files that can't be read (such as password-protected PDFs). Hidden files and links are skipped.

**Text for scans.** The importer does no OCR. Put a scan's text beside it under the same name: `letter.jpg` and `letter.txt` (or `letter.jpg.txt`). For PDFs and multi-page TIFFs, separate the pages with form feeds, as `pdftotext` and Tesseract do. It is used for PDF pages that have no text of their own. Such text has no position on the page, so results and the agent show the whole page rather than a crop. For exact positions, make searchable PDFs instead, for example with [OCRmyPDF](https://ocrmypdf.readthedocs.io). Scans without any text are imported and counted in a note, but can't be found by searching.

## Collections

With one collection in `corpus.yaml`, everything goes there. With several, name the top-level folders after the collection ids (`letters/…`, `diaries/…`), pass `--collection <id>`, or fill in `collection` in `metadata.csv`.

## metadata.csv

Optional, at the top of the folder. One row per item you want to describe:

```csv
file,title,date,to
letters/1912/a12.pdf,"To Ada, about the orchard",1912-04~,Ada | Grace
letters/album,Photograph album,1914/1918,
```

- `file` (required): the path inside the folder. For a folder of images, the folder's path.
- `title`, `date`, `source_url`, `rights`, `collection`, `id`: as in [bundle-format.md](bundle-format.md#itemsjsonl). Dates look like `1912`, `1912-04`, `1912-04-30` or `1914/1918`, with `~` for approximate.
- Any field declared under `fields` in `corpus.yaml`. Separate several values with `|`.

Rows with no matching file and columns that aren't used are listed after the import. Without a title, the file's own (front matter, HTML title) or its name is used. Dates are never guessed.

## Ids and links

An item's id comes from its path: `letters/1912/a12.pdf` becomes `letters-1912-a12`. Links and citations contain it, so **renaming or moving a file breaks links to it**, unless you give it a fixed `id` in `metadata.csv`. Editing a text can also shift the numbering of the pages and passages after the edit.

## Limits

- PDF paragraphs, headlines and reading order are worked out from the layout. Tables and complicated layouts can come out in the wrong order.
- Splitting a PDF repeats fonts and images its pages share, so `bundle/files` can be larger than the originals. A note tells you when it is much larger.
- Each PDF is held in memory while it is read. Files over 2 GB can't be imported; split them first.
