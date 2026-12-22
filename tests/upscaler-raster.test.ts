import assert from 'node:assert/strict';
import test from 'node:test';

import { ACCUMULATE_HALF_SHADER, ACCUMULATE_SHADER } from '../vendor/upscaler/shaders/accumulate.ts';
import { BLIT_SHADER } from '../vendor/upscaler/shaders/blit.ts';
import { DEBUG_SHADER } from '../vendor/upscaler/shaders/debug.ts';
import { EASU_SHADER } from '../vendor/upscaler/shaders/easu.ts';
import { toRasterShader } from '../vendor/upscaler/shaders/raster.ts';
import { RCAS_SHADER } from '../vendor/upscaler/shaders/rcas.ts';
import { RECONSTRUCT_SHADER } from '../vendor/upscaler/shaders/reconstruct.ts';

const DISPLAY_PASSES = {
  accumulate: [ACCUMULATE_SHADER, ['historyOut', 'locksOut']],
  accumulateHalf: [ACCUMULATE_HALF_SHADER, ['historyOut', 'locksOut']],
  rcas: [RCAS_SHADER, ['outputColor']],
  blit: [BLIT_SHADER, ['outputColor']],
  easu: [EASU_SHADER, ['outputColor']],
  debug: [DEBUG_SHADER, ['outputColor']],
} as const;

await test('every display-size pass of the upscaler has a render form', () => {
  for (const [name, [compute, outputs]] of Object.entries(DISPLAY_PASSES)) {
    const { code, targets } = toRasterShader(compute);
    assert.deepEqual(
      targets.map((target) => target.name),
      outputs,
      name
    );
    // Nothing of the compute form is left, and each output became a color target.
    for (const gone of ['@compute', 'texture_storage_2d', 'textureStore(', 'global_invocation_id']) {
      assert.ok(!code.includes(gone), `${name} still has ${gone}`);
    }
    assert.ok(!/\breturn;/.test(code.slice(code.indexOf('@fragment'))), `${name} returns nothing`);
    for (const [location, output] of outputs.entries()) {
      assert.ok(code.includes(`@location(${location}) ${output} : vec4f`), name);
      assert.ok(code.includes(`rasterTargets.${output} = `), name);
      // The binding the output had is free: the render form does not declare it.
      assert.ok(!code.includes(`@binding(${targets[location]!.binding}) var ${output}`), name);
    }
    assert.ok(code.trimEnd().endsWith('return rasterTargets;\n}'), name);
  }
});

await test('the render form of accumulate keeps its early exit', () => {
  const { code } = toRasterShader(ACCUMULATE_SHADER);
  // A reset stores both targets and leaves before any history is read.
  const reset = code.indexOf('rasterTargets.locksOut = rn16(vec4f(0.0, 0.0, 0.0, currentAlpha));');
  assert.ok(reset > 0);
  assert.ok(/^\s*return rasterTargets;/.test(code.slice(reset).split('\n')[1]!));
});

await test('a pass that does not fit the rewrite is refused', () => {
  // Reconstruct scatters into a storage buffer: it has no render form.
  assert.throws(() => toRasterShader(RECONSTRUCT_SHADER), /raster form/);
  assert.throws(
    () => toRasterShader(BLIT_SHADER.replace('textureStore(outputColor', 'textureStore(other')),
    /raster form/
  );
});

await test('only the 16-bit form of accumulate asks for 16-bit floats', () => {
  // The directive has to come before everything else, in the render form too.
  assert.ok(ACCUMULATE_HALF_SHADER.startsWith('enable f16;'));
  assert.ok(toRasterShader(ACCUMULATE_HALF_SHADER).code.startsWith('enable f16;'));
  // A device without the feature refuses a shader that so much as names the type.
  assert.ok(!/\bf16\b/.test(ACCUMULATE_SHADER));
});
