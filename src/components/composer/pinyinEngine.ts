// Loaded through a dynamic import from contactSuggestions so pinyin-pro stays
// in its own async chunk; a static named import here still lets Rollup
// tree-shake the parts of pinyin-pro the composer never calls.
import { pinyin } from 'pinyin-pro';

export type PinyinFn = typeof pinyin;

export { pinyin };
