# minifoto

A photo app for a family: a web UI in TypeScript and React, in `frontend/`, and a small Go server between it and Immich, in `backend/`. They come together as one binary. The worst things it can do are to change a photo or an album nobody meant to change, and to let the photos be seen from outside. When in doubt, do nothing and say so.

## Language

- Everything in this repository is in English: code, comments, tests, docs and commit messages. The exceptions are below.
- The words on the screen are in Japanese and English, all of them in `frontend/src/messages`. A new one is added in both languages in the same commit. Dates, numbers and plurals are left to `Intl`.
- Japanese is only in `frontend/src/messages/ja.ts`, in browser tests of the Japanese screen, and in the table of place names.
- The server sends no words for the screen. A failure has a code, and the UI has the words for it.

## Never reach the real photos

- This repository is public, and so is all of its history. Every name, place, date, count and picture in it is made up. Never copy one from a real library, a log or a screenshot, not even to reproduce a bug.
- Tests use made-up photos and servers they start themselves. `backend/internal/e2eserver` takes no arguments, and from the environment only where temporary files go (`TMPDIR`), so that it cannot be pointed at a real Immich; keep it so. The one thing it is told, on the first line of its standard input, is the name of a set of made-up photos.
- The environments for development (`mise run dev`, in `frontend/dev`) run that same server, and are given the name of a set and nothing else. Never add a way to name an Immich, a key or a directory.
- The server has no default directories. Never add one: a development server must not write to the files of the real one.
- Never log the token of the URL, the API key, or anything about a photo or a person.

## The server

- `backend/arch_test.go` holds the layers of the packages and what each may import. A new package goes into the table first. The server uses the standard library alone.
- A package defines the interfaces it needs, and `backend/internal/app` passes in what fulfills them. Arguments are read only by `app.Main`, which `main.go` calls; everything else is given its settings, logger and clock.
- The answers of the API are the types in `backend/internal/server/api.go`. After changing one, run `mise run types`. What holds for every request to the API is in `serveAPI`, its one way in. A slice is never answered as null.
- A client for another server gets a transport of its own, without a proxy. The one of `net/http` takes a proxy from the environment, which would be sent the API key, and an `http.Client` that names none uses it. `backend/.golangci.yaml` says how to add one.

## The UI

- The folders of `frontend/src` are layers: `app`, `pages`, `features`, `ui`, `grid`, `photos` and `stores`, then `api`, `messages` and `lib`. Each imports only from those after it. The table in `frontend/checks/layers.ts` holds them and what each may use, and `mise run test` checks it. A new folder or package goes into the table first.
- `grid` and `photos` work without React, because React must not run on every scroll.
- A value has one owner: `photos` the photos, TanStack Query everything else from the server, `stores` what only this browser knows, the URL what is open.
- Colors, and the sizes and times that CSS uses, are the variables in `frontend/src/ui/tokens.css`. What TypeScript computes places and motions from is beside that code, in `grid` and `features/viewer`, and the CSS does not repeat it.
- Adding a dependency is the owner's decision. Ask first.

## Checking a change

- `mise run test`, `mise run lint`, `mise run e2e` and `mise run vuln`.
- `mise run e2e` and `mise run e2e:server` build the UI again, and the files the Go build embeds are gone meanwhile. In the same checkout, do not run either together with a check that builds Go.
- The pages of `mise run dev` do not have the CSP of the product. Only `mise run e2e` finds what the CSP forbids.
- Tests find elements by role and name. What has none, such as the strip, which is hidden from screen readers, is found by an attribute, and never by a class of our own. Do not use a stand-in for the DOM, and do not mock modules.
- CI is much slower than a Mac. A test waits for the very value it checks, not for the end of a motion or for an answer to have come.
- Playwright run by itself tests the last build that succeeded, so see that `mise run e2e:server` succeeds first.
- A browser test that makes something fail on purpose takes the errors it expects in the console off `problems` itself, and only those.
- A build in a `git worktree` has no commit in `--version`. To see it, build in an ordinary clone.
