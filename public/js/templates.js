// The app's drawing templates: one store shared by every chart (see draw-templates.js), kept in the settings.
import { store } from './util.js';
import { TemplateStore } from './draw-templates.js';

export const templates = new TemplateStore(store);
