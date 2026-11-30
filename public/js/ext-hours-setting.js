// The setting "colour extended-hours sessions in the chart" (default on): store key `sessionTint`.
import { store } from './util.js';

export const sessionTint = () => store.get('sessionTint', true) !== false;
export const setSessionTint = (on) => store.set('sessionTint', !!on);
