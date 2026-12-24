# Sample corpus

Nine items, about 0.4 MB, covering every kind of input `corpus -- import folder` takes. The tests run on it. To try the app with it (no API key or sign-in needed; the agent's answers are scripted):

```bash
npm run sample
```

| File | Shows |
|---|---|
| `speeches/1789-washington.txt` | Plain text, divided into pages |
| `speeches/1793-washington.html` | HTML; navigation and footer are left out |
| `speeches/1801-jefferson.pdf` | PDF with its own text |
| `speeches/1861-lincoln.md` | Markdown with title and date in front matter |
| `speeches/1865-lincoln.pdf` + `.txt` | PDF of scans, with its text in a file beside it |
| `poems/songs-of-innocence.txt` | Text with page breaks (form feeds) |
| `poems/songs-of-experience.pdf` | PDF of verse |
| `poems/the-tiger.jpg` + `.txt` | One scan and its text |
| `poems/two-poems/` | A folder of page images as one item |
| `metadata.csv` | Titles, dates and an extra `author` field |

**Sources.** The texts are in the public domain: US presidential inaugural addresses, and *Songs of Innocence and of Experience* by William Blake (1757–1827). They were taken from the text collections distributed with NLTK, small transcription errors included. The "scans" and PDFs are not historical documents; they were typeset from those texts for this sample.
