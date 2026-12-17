# abandoned-places

[Play Abandoned Places](https://krispya.github.io/abandoned-places/) in a browser with WebGPU, on a computer or a phone.

Click to enter the office. Move with WASD or the arrow keys, look with the mouse, and hold Shift to sprint. Press Escape to release the mouse.

On a phone, hold it upright and put one thumb anywhere on the screen. Drag up to walk, farther up to run, or down to back up. Hold left or right to turn, even while walking. Lift your thumb to stop and hide the stick.

Each visit generates a new layout. Share a route by adding a seed to the URL, like [this office](https://krispya.github.io/abandoned-places/?seed=47).

## Project Architecture

This project uses [Vite](https://vitejs.dev/) as the bundler for fast development and optimized production builds.

- `src/frontends/webgpu/main.ts` starts the browser game
- `tests/` contains your test files
- Static assets can be placed in the `public` folder

## Libraries

The following libraries are used - checkout the linked docs to learn more

- [Vite](https://vitejs.dev/) - Next generation frontend tooling

## Tools

- [Oxlint](https://oxc.rs/docs/guide/usage/linter) - A fast linter for JavaScript and TypeScript
- [Prettier](https://prettier.io/) - Opinionated code formatter

## Development Commands

- `pnpm install` to install the dependencies
- `pnpm run dev` to run the development server and preview the app with live updates
- `pnpm run build` to build the app into the `dist` folder
- `node --test tests/*.test.ts` to run the tests

## Deployment

Pushes to `main` run the type checker and tests, then build and publish `dist` to GitHub Pages. You can also run [the deployment workflow](https://github.com/krispya/abandoned-places/actions/workflows/pages.yml) manually.
