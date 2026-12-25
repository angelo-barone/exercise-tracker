# Development notes

One HTML file, plain JavaScript, no framework and no build step. All paths are relative, so the app works under a GitHub Pages subpath.

## Storage

- A small adapter (`localDb` in `index.html`) puts a document store interface over `localStorage`: collections, documents, get, set and delete.
- Collections: `custom` (exercises), `sessions` (one per date and day), `progress`, `notes`, `meta`, and optionally `body`, `food` and `goals`.
- A failed save throws an error, and the header shows "not saved" with a retry.
- Restoring a backup replaces everything and first keeps a safety copy of what was on the phone.
- Exercise ids carry history, so an existing id is never renamed.

## Program updates

The app fetches `program.json` on every online open and never caches it. Applying an update writes only to `custom`. The format is in [PROGRAM_FILE.md](PROGRAM_FILE.md).

If a new program file needs new app code, release the app first and the program file second. Older versions ignore fields they don't know.

## Sync server (optional)

`worker/index.js` is a Cloudflare Worker with a key value store.

| Route | Purpose |
|---|---|
| `POST /sync` | The phone sends its latest copy, using the write key |
| `GET /data`, `GET /status` | Read the copy back, using the read key |
| `GET /setup` | Makes both keys once, then answers 410 |
| `POST /hublink`, `POST /mcp/<key>` | A read only connector that returns a short workout summary |

- The phone is always the master. The server never changes phone data, and a failed send never blocks a save.
- A send that holds fewer workouts than the stored copy keeps the larger one aside, which protects against a wipe.
- The keys are random, made on the server, and never in this repository.

## Releasing

1. Edit `index.html`.
2. Raise `APP_VERSION` in `index.html` and `CACHE_VERSION` in `sw.js`. Without the second one, phones may keep the old copy.
3. Run every test file (see the README). All checks must pass.
4. Push to `master`. GitHub Pages updates in about a minute.

The tests use `tests/fake-test-data.json`, a made up backup. Real backups are never committed.
