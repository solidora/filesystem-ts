# Try @solidora/filesystem

- `native.ts`: the production provider. It writes real files in the `data` folder, so each run adds a line to the journal.
- `deterministic.ts`: the test provider. The files are in memory, and the output is the same on every run.
- `browser.ts`: the production provider in a web page, shown by `index.html`. It keeps its files in the browser, so each reload adds a line to the journal.
- `journal.ts`: the application code all of them use.

Edit a file, then run it again in the terminal:

```bash
npm run native
npm run deterministic
npm run browser
```

The last one opens a preview of the page. Stop it with Ctrl+C.
