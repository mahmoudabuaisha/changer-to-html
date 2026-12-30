import '../css/app.css';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { fontFaceCss } from './render/fonts.ts';
import { PAGE_CSS } from './render/render.ts';

const files = import.meta.glob<string>(['/node_modules/@fontsource/{cairo,amiri,ibm-plex-sans-arabic}/files/*-{arabic,latin}-{400,700}-normal.woff2'], { eager: true, query: '?url', import: 'default' });
const style = document.createElement('style');
style.textContent = PAGE_CSS + fontFaceCss((pkg, subset, weight) => files[`/node_modules/@fontsource/${pkg}/files/${pkg}-${subset}-${weight}-normal.woff2`]);
document.head.append(style);

createApp(App).use(createPinia()).mount('#app');
