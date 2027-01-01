let factory;
export function setTranslationWorker(fn) { factory = fn; }
export function createTranslationWorker() { return factory(); }
