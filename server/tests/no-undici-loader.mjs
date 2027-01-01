export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'undici') throw Object.assign(new Error('Optional undici disabled by this test'), { code: 'ERR_MODULE_NOT_FOUND' });
  return nextResolve(specifier, context);
}
