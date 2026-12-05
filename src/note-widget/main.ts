import { createApp } from 'vue';
import { createPinia } from 'pinia';
import NoteWidgetApp from './NoteWidgetApp.vue';

import '@/styles/fonts.css';
import '@/styles/theme.css';
import '@/styles/shared.css';
import '@/styles/pixel-icons.css';
import '@/styles/line-icons.css';
import '@/styles/desktop.css';
import './note-widget.css';

createApp(NoteWidgetApp).use(createPinia()).mount('#note-widget');
