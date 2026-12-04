export const PRIME_IMAGE = Object.freeze({
  capability: 'image.generate.prime',
  implementation: 'sd15.vulkan.local',
  model: 'sd-v1-5-pruned-emaonly-fp16',
  modelSha256: 'e9476a13728cd75d8279f6ec8bad753a66a1957ca375a1464dc63b37db6e3916',
  backend: 'Vulkan0',
  version: 'master-1147-3b0426f',
  size: 320,
});
const SHA256 = /^[0-9a-f]{64}$/;
function exactKeys(object, keys) {
  return !!object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}
export function validImageInput(value) {
  if (!exactKeys(value, ['mode', 'prompt']) || !['text-to-image', 'image-to-image'].includes(value.mode)) return false;
  const prompt = value.prompt;
  return typeof prompt === 'string' && prompt.length > 0 && prompt.length <= 512 &&
    prompt.trim() === prompt && !prompt.startsWith('-') && !/[<>\\/:\p{Cc}]/u.test(prompt);
}
export function validImageOutput(value) {
  return exactKeys(value, ['width', 'height', 'output_sha256', 'model', 'backend', 'model_sha256', 'runtime_version']) &&
    value.width === PRIME_IMAGE.size && value.height === PRIME_IMAGE.size &&
    typeof value.output_sha256 === 'string' && SHA256.test(value.output_sha256) &&
    value.model === PRIME_IMAGE.model && value.backend === PRIME_IMAGE.backend &&
    value.model_sha256 === PRIME_IMAGE.modelSha256 && value.runtime_version === PRIME_IMAGE.version;
}
export function matchesPrimeImageCapability(value) {
  return value?.capability === PRIME_IMAGE.capability && value.implementation === PRIME_IMAGE.implementation &&
    value.model === PRIME_IMAGE.model && value.version === PRIME_IMAGE.version && value.backend === PRIME_IMAGE.backend &&
    value.features?.model_sha256 === PRIME_IMAGE.modelSha256 && value.max_concurrency === 1;
}
