import { basicMultiChannelPerlin } from '@pmndrs/klipp';

// A slow sway, mostly in the direction of the gaze. Angles are in degrees.
export const BALANCE = basicMultiChannelPerlin.createParams({
  positionAmplitude: [0.004, 0.003, 0.003],
  positionFrequency: [0.25, 0.3, 0.22],
  rotationAmplitude: [0.22, 0.26, 0.12],
  rotationFrequency: [0.21, 0.17, 0.14],
});

// A smaller, quicker tremor of muscle underneath.
export const TREMOR = basicMultiChannelPerlin.createParams({
  positionAmplitude: [0.0004, 0.0004, 0.0004],
  positionFrequency: [3.1, 3.7, 2.9],
  rotationAmplitude: [0.02, 0.02, 0.01],
  rotationFrequency: [3.4, 2.8, 3.9],
});
