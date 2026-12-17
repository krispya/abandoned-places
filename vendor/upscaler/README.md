# Vendored @pmndrs/upscaler core

The engine-agnostic core of [@pmndrs/upscaler](https://github.com/pmndrs/upscaler), copied from `packages/core/src` at tag `v0.6.1` (commit `7099a01`). MIT licensed, see `LICENSE`. The tests, the benchmark candidates' harness and `shaders/README.md` stayed upstream. `@pmndrs/downsampler` remains an npm dependency.

The game imports `index.ts` from `src/frontends/webgpu/renderer.ts`.

## Changes from upstream

Mechanical, to compile under this project's settings (`erasableSyntaxOnly`, Node type stripping):

- Relative imports carry their `.ts` extension.
- `QualityMode` and `DebugView` are `as const` objects with a type of the same name instead of enums.
- `UpscalerNotReadyError` and `EveryTexelExposure` assign their fields in the constructor body instead of through parameter properties.

Functional:

- **Render form of the display-size passes.** `UpscalerCoreOptions.displayPasses: 'render'` runs accumulate, RCAS, blit, EASU and the debug view as fullscreen triangles instead of compute passes. `shaders/raster.ts` rewrites each compute source into a fragment shader by exact substitutions and throws on a miss, so each pass keeps one body. `internal/RasterPass.ts` compiles and encodes them. The default is still `'compute'`.
- **`CoreTextureDescriptor.drawn`.** With `displayPasses: 'render'` the output, history, locks and EASU textures are created with `RENDER_ATTACHMENT` and without `STORAGE_BINDING`.
- **Separable Lanczos weights in accumulate.** The nine upsample weights come from six kernel evaluations, three an axis, instead of eighteen. The weights are the same numbers.

## Measurements

MacBook, phone-sized frame (393×695 to 786×1390), temporal path, per pass in ms:

| | accumulate | RCAS |
| --- | --- | --- |
| Chrome, 0.6.1 | 0.65 | 0.12 |
| Chrome, separable weights, compute | 0.44 | 0.12 |
| Chrome, separable weights, render | 0.45 | 0.12 |
| WebKit, 0.6.1 | 0.94 | 0.17 |
| WebKit, separable weights, compute | 0.70 | 0.19 |
| WebKit, separable weights, render | 0.49 | 0.09 |

With the jitter phase pinned, a screenshot of the compute form with separable weights is identical to 0.6.1, and the render form differs from it by at most 1/255.

On an iPhone 16 with 0.6.1, hot, the same frame cost 5.6 ms in accumulate, 5.5 ms in RCAS and 3.8 ms in blit when sharpening was off. The render form has not been timed on a phone yet.
