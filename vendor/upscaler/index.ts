// Engine-agnostic public surface: everything here runs on a bare GPUDevice.
export { UpscalerCore, type UpscalerCoreOptions } from './UpscalerCore.ts';
export { MomentsCore, type MomentsCoreOptions, type MomentsPassConfig, type MomentsSpace } from './MomentsCore.ts';
export {
    createDeviceTextureAllocator,
    type CoreTexture,
    type CoreTextureDescriptor,
    type CoreTextureFormat,
    type TextureAllocator,
} from './textures.ts';
export { UpscalerNotReadyError } from './initializationError.ts';
export {
    DebugView,
    QualityMode,
    type DispatchInputs,
    type FrameCamera,
    type GuideDispatchInputs,
    type JitterOffset,
    type RuntimeSettings,
    type TemporalGuides,
    type DepthMode,
    type UpscalePath,
    type UpscalerConfig,
} from './types.ts';
export { halton, generateJitterSequence } from './math/halton.ts';
export { getJitterPhaseCount, JitterSequence } from './math/jitter.ts';
export { getQualityModeRatio, getRenderResolution, QUALITY_MODE_RATIOS } from './math/resolution.ts';
