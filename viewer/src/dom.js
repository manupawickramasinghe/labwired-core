// Small helpers to make and find elements.
export { make } from './make.js';
export const $ = (id) => document.getElementById(id);

/** Is it a place where keys are for writing? */
export const isWriting = (target) => Boolean(target?.closest?.('input:not([type=radio], [type=checkbox], [type=range]), textarea, select'));
