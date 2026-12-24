# Try @solidora/filesystem

- `native.ts`: the production provider. It writes real files in the `data` folder, so each run adds a line to the journal.
- `deterministic.ts`: the test provider. The files are in memory, and the output is the same on every run.
- `journal.ts`: the application code both of them use.

Edit a file, then run it again in the terminal:

```bash
npm run native
npm run deterministic
```
