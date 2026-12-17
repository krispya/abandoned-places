<!-- managed:start -->

## Workspace Tools

- **Package Manager:** pnpm
- **Linter:** oxlint
- **Formatter:** prettier

### After Editing

✅ After editing files, check the types for errors and then format and lint only the files changed for the current task.

```sh
# Example
pnpm typecheck
# Run format and lint for only files modified
pnpm exec prettier --config .config/prettier.json --ignore-path .config/prettierignore --write src/App.tsx src/core/systems/move-entity.ts
pnpm lint -- src/App.tsx src/core/systems/move-entity.ts
```

❌ Avoid unless explicitly approved:

```sh
pnpm format
pnpm lint
```

<!-- managed:end -->

## Koota app conventions

- Organize an app's source by domain. A domain is a directory that owns one concept. Introduce one when you can name the concept and state its responsibility in one sentence.
- A domain's contract is its code. Traits describe state, actions expose commands, and systems expose work a schedule can order.
- Compose complex domains from simpler ones. Dependencies point toward the simpler domain, and the schedule coordinates peers.
- Let structure follow substance. A concept earns its own file when it becomes substantial, and its own directory when it has supporting pieces.
- The app runs without a frontend. A frontend projects the world and hosts input under `src/frontends/<name>/`, and code outside `src/frontends/` never imports from it.

The shape, trimmed from [N-body](examples/n-body/src):

```
src/
  time/           # a simple domain that others depend on
    traits.ts
    systems.ts
  bodies/         # a domain composed on top of time
    traits.ts
    actions.ts
    systems.ts
  frontends/
    three/        # one projection of the world
  world.ts
  schedule.ts     # orders the systems of every domain
  headless.ts     # runs the app with no frontend
```
