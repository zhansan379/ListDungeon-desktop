import { createApp } from 'vue';
import WidgetApp from './WidgetApp.vue';
import '@/styles/fonts.css';
import '@/styles/theme.css';
import '@/styles/pixel-icons.css';
import '@/styles/line-icons.css';
import './widget.css';
import './widget-ui.css';
import '@/styles/tags.css';

createApp(WidgetApp).mount('#widget');
