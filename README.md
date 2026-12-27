# minifoto

A photo app for a family, in front of [Immich](https://immich.app). Immich keeps the photos, and minifoto is for looking at them and putting them in order: a web UI in TypeScript and React, and a small Go server, built into one binary.

> [!NOTE]
> It cannot be used yet. It does not read photos from Immich so far, and there is no release.

## Development

You need [mise](https://mise.jdx.dev), Go and pnpm. `backend/go.mod` has the lowest version of Go, and `frontend/package.json` the version of pnpm. mise installs the other tools.

```sh
mise run build   # build bin/minifoto, with the web UI in it
mise run test    # run every test but the ones that drive a browser
mise run e2e     # drive the UI in Chromium and WebKit
mise run lint    # run every linter
mise run vuln    # look for known vulnerabilities
```

`mise tasks` lists the rest. The tests use made-up photos and servers they start themselves, and never need an Immich.

[AGENTS.md](AGENTS.md) has the rules the code follows.

## License

[MIT](LICENSE)
