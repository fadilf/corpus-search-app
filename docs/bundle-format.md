# Bundle format

A **bundle** is the one format `npm run corpus -- build` reads. Adapters write it from a particular source (`import folder …`, or the [Rice example](../examples/rice/README.md)). For anything else, write it with a script of your own, then:

```bash
npm run corpus -- check            # lists every problem with its file and line
npm run corpus -- build            # writes data/corpus.db and data/tree
```

`build` runs the same checks and changes nothing if there are errors.

```
bundle/
  items.jsonl            one line per item (issue, volume, letter, report…), in browsing order
  pages/<item id>.jsonl  one line per page of that item
  files/…                page PDFs or images; optional, may live elsewhere (see PDF_SOURCE)
```

## items.jsonl

```json
{"id": "a12", "collection": "letters", "title": "To Ada, about the orchard", "date": "1912-04~", "source_url": "https://…", "rights": "…", "fields": {"to": ["Ada", "Grace"]}}
```

| Key | Required | Rule |
|---|---|---|
| `id` | yes | Letters, digits, `_`, `-`. Unique across the corpus, ignoring case. It is part of every URL and citation, so don't change it later |
| `collection` | yes | An id from `corpus.yaml` |
| `title` | yes | |
| `date` | no | `1969`, `1969-11`, `1969-11-13`, or a range `1914/1918`. A trailing `~` means approximate |
| `source_url` | no | http(s) link to the original |
| `rights` | no | Rights statement, shown with each page |
| `fields` | no | Values (text or a list of texts) for fields declared in `corpus.yaml`; shown with each page |

## pages/&lt;item id&gt;.jsonl

```json
{"page": 1, "text": "Dear Ada,\n\nThe orchard is in blossom."}
{"page": 2, "label": "ii", "size": [1704, 2400], "image": "a12-2.jpg", "ocr": "some-model", "regions": [{"type": "headline", "bbox": [150, 170, 1380, 330], "text": "Postscript"}]}
```

| Key | Required | Rule |
|---|---|---|
| `page` | yes | Whole number from 1, unique in the item. Numbers may be skipped. For text without pages, use section numbers |
| `text` or `regions` | exactly one | `text` becomes one region per paragraph (split at blank lines). Use `"regions": []` for a blank page |
| `label` | no | Printed page number, if it differs from `page` |
| `size` | with any `bbox` | `[width, height]` of the pixel space the boxes use. It need not match the image's resolution |
| `image` | no | Path under `PDF_SOURCE`: a single-page PDF, JPEG, PNG, WebP or TIFF |
| `ocr` | no | What produced the text. Leave out for text that isn't OCR |

**Regions** are the units that get cited: a headline, a paragraph, a caption.

| Key | Rule |
|---|---|
| `text` | May be empty, e.g. for a picture |
| `type` | `headline`, `body` (default), `caption`, `listing`, `picture` or `other`. Used by the "where on the page" filter |
| `label` | Your own name for the kind of region, e.g. `Section-header`. Shown to the agent |
| `bbox` | `[x0, y0, x1, y1]` in `size` pixels from the top left |
| `n` | The region's number in citations (`a12.p2.r7`). Default: its position in the list. Set it if you may re-process pages later, so existing citations keep pointing at the same text |

## Warnings

These don't stop a build: pages without text, boxes that are empty or extend past the page, images missing from `files/`, and page files with no item.

# corpus.yaml

Names and describes the corpus. Read from `./corpus.yaml`, or the file `CORPUS_CONFIG` names, by both the commands above and the running app (restart it after a change). Unknown keys are errors, so typos don't go unnoticed.

```yaml
name: Harbor Letters
description: Letters from one family, 1890–1930.   # sign-in page
collections:                      # at least one
  letters:                        # the id used in items.jsonl
    name: Letters
    label: Letter                 # short tag; default: name
    item: letter                  # what one item is called; default: item
    items: letters                # plural; default: item + "s"
    cite: title                   # name sources by title (default), or by date: "The Gazette · Nov 3, 1920"
fields:                           # optional extra metadata
  to: { label: Recipient }
source: { label: County Archive } # text of source_url links; default: Source
search:
  placeholder: Search every letter
agent:
  about: Transcribed by hand. Spelling is as written.   # told to the agent; names, counts and dates are added for you
  placeholder: e.g. Who was at the wedding?
  examples:                       # up to 6 suggested questions
    - What did Ada write about the orchard?
access:                           # who may use the site; see users.md
  read: signin                    # search and pages: signin (default) or public. The agent always needs sign-in
  signup: invite                  # who may join: invite (default), domain or open
  domains: []                     # for signup: domain
  limits: { user_per_day: 40, site_per_day: 500 }   # questions to the agent
```
