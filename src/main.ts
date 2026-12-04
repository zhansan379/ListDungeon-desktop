import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router';

import './styles/fonts.css';
import './styles/theme.css';
import './styles/shared.css';
import './styles/pixel-icons.css';
import './styles/line-icons.css';
import './styles/desktop.css';
import './styles/tags.css';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
