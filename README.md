# minifoto

A photo app for a family, in front of [Immich](https://immich.app). Immich keeps the photos, and minifoto is for looking at them and putting them in order: a web UI in TypeScript and React, and a small Go server, built into one binary.

> [!NOTE]
> It cannot be used yet, and there is no release. The UI shows the library: all photos by date, in more or fewer columns, as squares or in their own shape. A photo opens as large as the screen, where one goes on to the next, zooms in, plays a video, and saves the file to the device. It changes nothing yet: there is no way to select photos, to put them into albums or to delete them. All there is of the collections is a map without photos.

## Development

You need [mise](https://mise.jdx.dev), Go and pnpm. `backend/go.mod` has the lowest version of Go, and `frontend/package.json` the version of pnpm. mise installs the other tools.

```sh
mise run dev     # look at the UI while changing it, with made-up photos
mise run build   # build bin/minifoto, with the web UI in it
mise run test    # run every test but the ones that drive a browser
mise run e2e     # drive the UI in Chromium and WebKit
mise run lint    # run every linter
mise run vuln    # look for known vulnerabilities
```

`mise run dev` serves the UI from its sources and shows a change as soon as the file is saved. `mise run dev:up` does the same in the background, at an address of its own for each worktree, such as `http://my-worktree.minifoto.localhost:24417/`. After a change to the Go code, run it again. Both take the name of a set of photos: `empty`, `ordinary`, `plain` or `large`. `mise run dev:ls` lists what is running, and `mise run dev:down` stops the one of this worktree. Only this machine can open them.

`mise tasks` lists the rest. The tests use made-up photos and servers they start themselves, and never need an Immich.

[AGENTS.md](AGENTS.md) has the rules the code follows.

## License

[MIT](LICENSE)
