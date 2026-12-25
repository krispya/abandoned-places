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
- **Relighting history.** The shading-change pass also writes how much brighter the light on each 4×4 render block is than last frame, and accumulate scales its history by that before rectifying it. Upstream leaves stale light to the variance clip, whose box is as wide as the texture is contrasty: when a room's lights flashed, plain wall followed at once while seams, stains and torn paper kept the old light and stood out as rings. Accumulate also corrects history for the auto-exposure's own drift whenever the detector is on. FSR 3.1, Arm ASR and Snapdragon GSR 2 have no counterpart: they drop or clamp history when the light changes.
- **What the relight may judge by.** Two kinds of tile used to invent a change of light, and history scaled by it left dark and glowing blotches. Over a wire mesh, such as the shopping carts, every quad is busy and all of them change together as the wires drop in and out of the texels, so agreement within a tile proved nothing. A 16×16 tile now needs a summed weight of 150 to 500 to be believed, and one that falls short asks the 32×32 around it, counted as a single tile. Along the right and bottom edges, quads past the picture repeated its last texel, read as perfectly flat and outvoted the rest, so they no longer vote. On a settled heap of carts under steady light, at 280×496, the share of the picture carrying more than a quarter stop of false light went from about 1 % to none, and the marks left during a flash stayed within a few percent of what they were. The pass takes 0.001 ms more on the Mac.
- **Shading-change pass by 4×4 block.** Upstream runs a thread per 2×2 render block, so each 4×4 block was resolved four times over. Now a thread covers a 4×4 block, reads four texels at a time with gathers, and searches the block memory only for a block that looks changed. The response is the same to within rounding. The pass has an explicit bind group layout (`ComputePass.create` takes one), because the luma history is `r32float` and an automatic layout asks for a filterable format wherever a sampler is used. `guides.shadingSignal` is now `rgba16float` at a quarter of the render size: r is the response as before, g the relight. Accumulate reads both with one filtered sample, where it took the response unfiltered.
- **Accumulate's nine taps written out, at 16 bits where the device allows it.** The taps are generated as nine blocks, the middle one first, where upstream loops over them. `createAccumulateShader(f16)` makes two shaders from the one body: `ACCUMULATE_SHADER` at 32 bits, and `ACCUMULATE_HALF_SHADER`, whose upsample and weights run at 16 bits. The core takes the second when the device it was given has `shader-f16`, so the app has to request that feature with the device. History and its blend stay at 32 bits, since rounding there would build up from frame to frame. The 16-bit moments are taken from the middle tap and scaled by 16, because the squares of small differences would otherwise vanish on a nearly flat wall.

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

The relight and the 4×4 form, same phone, each pass run some hundreds of times on one frozen frame with the forms alternated, median ms:

| | shading change, light steady | shading change, light changing | accumulate |
| --- | --- | --- | --- |
| before the relight | 0.143 | 0.143 | 1.70 |
| relight, a thread per 2×2 | 0.237 | 0.230 | 1.76 |
| relight, a thread per 4×4 | 0.125 | 0.125 | 1.73 |

Skipping the relight in frames where no light changes saved nothing measurable, so it always runs. With the scene at 604×1069 the pass read 0.44, 0.60 and 0.50 ms. In that pass, writing a vector's components in a loop made it half as slow again on the phone, and gathers were no faster than single loads.

Accumulate with its taps written out, measured the same way, median ms:

| | loop, 32-bit | written out, 32-bit | written out, 16-bit |
| --- | --- | --- | --- |
| iPhone 16, scene at 393×695 | 1.65 | 1.29 | 1.19 |
| iPhone 16, scene at 604×1069 | 1.88 | 1.35 | 1.25 |
| MacBook, Chrome, scene at 393×695 | 0.352 | 0.336 | 0.320 |

At 16 bits the loop alone read 1.56 to 1.59 ms on the phone, so most of the gain is from writing it out. Against the loop, one pass over the same frame differs in the stored colour by at most 0.0005 at 32 bits and 0.005 at 16. Settled pictures differ by 0.0014 to 0.0056 stops rms at 16 bits, and shimmer and the error during a flash are the same. RCAS at 16 bits saved less than 0.01 ms, so it stays at 32.

Settings, same phone: thin-feature locks off changed nothing. Shading-change detection off saves only its own pass (0.25 ms at 393×695, 0.55 ms at 604×1069). Blit in place of RCAS saves 0.1 ms.
