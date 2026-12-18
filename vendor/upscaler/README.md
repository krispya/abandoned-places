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

iPhone 16, Safari, same frame size, phone cool, the two forms alternated (both with separable weights), ms:

| | accumulate | RCAS | every pass of the frame |
| --- | --- | --- | --- |
| compute, scene at 393×695 | 2.2 | 0.62 | 9.1 |
| render, scene at 393×695 | 1.85 | 0.32 | 8.3 |
| compute, scene at 604×1069 | 2.1 | 0.71 | 14.5 |
| render, scene at 604×1069 | 1.83 | 0.31 | 13.6 |

After three minutes flat out at 604×1069, one sequence read 22.4 ms for the whole frame in the compute form, 12.7 ms in the render form and 23.7 ms in the compute form again, with the game's own scene pass at 16 and 8 ms. The phone locked before that could be repeated, so it is unconfirmed. An earlier profile of 0.6.1 on a hot phone had read 5.6 ms in accumulate, 5.5 ms in RCAS and 3.8 ms in blit.

Where the render form of accumulate spends its 1.9 ms on the phone, from variants with parts removed:

- 0.35 ms for one tap and the two targets.
- 0.85 ms for the nine-tap upsample, of which the weights are 0.27 and the YCoCg statistics 0.15. Reading one texel nine times was no faster, so it is arithmetic, not fetches.
- 0.75 ms for history and blending: Catmull-Rom over bilinear 0.12, `rn16` 0.1, the dering loads 0.04.

Settings, same phone: thin-feature locks off changed nothing. Shading-change detection off saves only its own pass (0.25 ms at 393×695, 0.55 ms at 604×1069). Blit in place of RCAS saves 0.1 ms.
