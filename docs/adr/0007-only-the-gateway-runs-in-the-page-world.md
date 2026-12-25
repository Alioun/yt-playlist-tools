# Only the gateway runs in YouTube's page world

Page-world code is one gateway per site. It sends every request and does every page read. Every feature runs in the extension's isolated world and reaches YouTube only through gateway jobs and streams. This keeps one page port as the only way into YouTube's internals, which is what the recorded-response tests replay (ADR-0005). It also keeps settings and Svelte out of YouTube's own JavaScript.

The gateway is built as two files. `page-<site>.js` starts at `document_start` with the page channel, hello, the account and the streams. `page-jobs-<site>.js` holds the requests, lanes, account guard, playlist and queue parsers and live request adapters. On a page's first job, the background injects the jobs file into that one tab through the Registrar, and the jobs file hands itself to the page half of its own build.

## Considered options

- **A page-world part for each feature:** it bypasses the single page port that recorded tests rely on, and it pushes settings into the page.
- **The gateway as one file with every job:** this was the first build. Every page then loaded the job code with the site core, even with only auto-add on, which never runs a job. The jobs moved into their own file on 2026-11-03 (G42, rebuild spec R200), which cut the eager page half from about 26 KB to about 14 KB.

## Consequences

- A page that never runs a job never loads the job code.
- The first job on a page waits for the injection, within its 10 s limit.
