# corpus-search

A website for searching and asking questions about a large collection of documents: newspapers, letters, reports, books. Give it a folder of PDFs, page images with text, or text files, and run it on your own server.

- **Search** every page, with filters for collection, date and where on the page a match is. Results open the page scan with the text highlighted on it.
- **Ask the agent** a question in plain language. It searches and reads the documents, then answers with citations that open the exact passage. You choose the AI provider, a model on your own machine included, or turn the agent off.
- **Decide who gets in:** invited people, your organization's single sign-on, or anyone. Daily limits keep the agent's cost in check.

![The agent answering a question about two of Lincoln's speeches, with numbered citations; one is open and shows the scanned page and its text](docs/images/agent.png)

| Search | The source, with the passage marked |
|---|---|
| ![Search results for "liberty", with filters for collection, date and place on the page](docs/images/search.png) | ![A page of Jefferson's inaugural address with one paragraph highlighted and its text beside it](docs/images/page.png) |

<sub>Screenshots show the included sample corpus. The agent's answer was written for the screenshot, not by a model; its quotations and citations are real.</sub>

It works with scans or plain text, with or without dates. It does **not** do OCR: scanned pages need their text already, for example from [OCRmyPDF](https://github.com/ocrmypdf/OCRmyPDF). It runs as one server with SQLite files, not on serverless hosts. The largest corpus it has been used with is about 1.5 GB of database and text.

## Try it

With Node 22 or later:

```bash
npm ci
npm run sample
```

This opens a small sample corpus at http://localhost:3000. It needs no key or sign-in; the agent's answers are scripted.

## Use your own documents

```bash
docker compose build
alias corpus='docker compose run --rm app corpus'
corpus init                               # name, address, AI provider
cp -r ~/my-documents site/documents
corpus import folder documents
corpus build
corpus user add you@example.org --admin   # prints your invite link
corpus doctor                             # checks everything
docker compose --profile https up -d
```

[docs/deploy.md](docs/deploy.md) explains each step, and how to do it without Docker.

## Documentation

| | |
|---|---|
| [Deploying](docs/deploy.md) | Docker, plain Node, container hosts, backups, updates |
| [Importing a folder](docs/folder-import.md) | Which files work, how they become items and pages, titles and dates |
| [Bundle format and corpus.yaml](docs/bundle-format.md) | Any other source, and every setting of the corpus |
| [Users and access](docs/users.md) | Invites, single sign-on, public sites, limits, what admins can see |
| [AI providers](docs/providers.md) | OpenRouter, OpenAI, Gemini, Ollama, gateways such as LiteLLM |
| [How it works](docs/how-it-works.md) | Search rules, the agent and its tools, page images |
| [Example: Rice](examples/rice/README.md) | An importer for a corpus with its own format |

## Development

```bash
npm ci
cp .env.example .env.local                # AUTH_DISABLED=1 skips sign-in; AGENT_MOCK=1 needs no AI key
npm run corpus -- init                    # writes corpus.yaml
npm run corpus -- import folder ~/my-documents
npm run corpus -- build
npm run dev
```

| Command | |
|---|---|
| `npm run dev` / `build` / `start` | Development server; production build; run that build |
| `npm run sample` | Build the [sample corpus](sample/README.md) and start the app on it; no API key or sign-in |
| `npm run corpus -- import folder <folder>` | Import a folder of documents into `./bundle` |
| `npm run corpus -- check` | List problems in the bundle |
| `npm run corpus -- init` | Write `corpus.yaml` and `.env` for a new site |
| `npm run corpus -- doctor` | Check settings, corpus, sign-in and AI provider |
| `npm run corpus -- user …` | Add, list and change users ([docs/users.md](docs/users.md)) |
| `npm run corpus -- build` | Build `corpus.db` and the text tree in `./data` from the bundle |
| `npm test` | All tests, on the sample corpus |
| `npm run typecheck` | TypeScript |

[CONTRIBUTING.md](CONTRIBUTING.md) has more.

## License

[Apache License 2.0](LICENSE). Builds and Docker images contain other software under its own licenses, listed in `THIRD_PARTY_LICENSES.txt` inside them; see [NOTICE](NOTICE). The texts in the sample corpus are in the public domain.
