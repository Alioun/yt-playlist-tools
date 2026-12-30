# Building Perchling for YouTube™ from source

Use Ubuntu 24.04 on ARM64 or x86-64 with Node 24. The listed build needs no secrets, environment variables or network access beyond the npm registry.

Bun installs the dependencies pinned in the lockfile. The build runs on Node with npm.

1. Install the exact dependencies pinned in `bun.lock` from the npm registry, with Bun 1.4.5 fetched through npm. Nothing is installed globally.

   ```sh
   npx --yes bun@1.4.5 install --frozen-lockfile
   ```

   Two other ways to get the same Bun are `npm install --global bun@1.4.5` and `curl -fsSL https://bun.com/install | bash -s "bun-v1.4.5"`.

2. Build the Firefox package on Node.

   ```sh
   npm run build:firefox
   ```

   This runs `wxt build -b firefox`. `wxt.config.ts` and `build/` use only Node APIs.

3. The output is in `.output/firefox-mv3/`. Compare it with the submitted package.

   ```sh
   diff -r .output/firefox-mv3 /path/to/unzipped-submission
   ```

For an unlisted Perchling Dev package only, set `GITHUB_RUN_NUMBER` to the fourth version component and run `bun scripts/firefox-dev.ts prepare .output/firefox-mv3/manifest.json` before comparing. This changes the name, short name, ID and version. Compare the files outside `META-INF/` and compare the manifest as JSON after signing.

## What the build does

WXT, on Vite, compiles the TypeScript and Svelte sources in `src/` and bundles each entrypoint. Every third-party package comes unmodified from npm and is listed in `package.json` and `bun.lock`. Release CI compares the extracted Firefox ZIP with the output of these steps on both architectures.

## Layout

| Folder | What it holds |
|---|---|
| `src/entrypoints/` | Thin WXT entrypoints |
| `src/background/` | Storage, script registration and adds |
| `src/page/` | The gateway to YouTube's client in the page |
| `src/site/` | The isolated-world core, the UI kit and the features |
| `src/ui/` | The popup, settings and the first-run page |
| `src/shared/` | Code the other folders share |
| `build/` | Build helpers |
| `src/livecheck/` | A page for the developer only. `build/livecheck.ts` drops it from every store build, and CI's `check:zip` verifies that. |

License: MPL-2.0.
