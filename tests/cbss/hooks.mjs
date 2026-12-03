// Node module hook: resolve "jose" to the local stub so tests need no npm install.
export async function resolve(specifier, context, next) {
  if (specifier === "jose") return { url: new URL("./jose-stub.mjs", import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
